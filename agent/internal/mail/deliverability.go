package mail

import (
	"context"
	"fmt"
	"net"
	"strings"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/dns"
	"clouddeck/agent/internal/sites"
)

const (
	actionDeliverabilityFix = "mail.deliverability.fix"
	dmarcDefaultPolicy      = "v=DMARC1; p=quarantine"
	deliverabilityTimeout   = 5 * time.Second
)

// DeliverabilityCheck represents the result of one mail/DNS deliverability check.
type DeliverabilityCheck struct {
	Name     string `json:"name"`
	Status   string `json:"status"`
	Detail   string `json:"detail"`
	Expected string `json:"expected,omitempty"`
	Actual   string `json:"actual,omitempty"`
	Fixable  bool   `json:"fixable"`
}

// DeliverabilityReport summarizes mail and DNS deliverability for a domain.
type DeliverabilityReport struct {
	Domain     string                `json:"domain"`
	Score      int                   `json:"score"`
	Checks     []DeliverabilityCheck `json:"checks"`
	DNSManaged bool                  `json:"dnsManaged"`
}

// dnsResolver abstracts net.DefaultResolver for unit tests.
type dnsResolver interface {
	LookupMX(ctx context.Context, name string) ([]*net.MX, error)
	LookupTXT(ctx context.Context, name string) ([]string, error)
	LookupAddr(ctx context.Context, addr string) ([]string, error)
}

var activeResolver dnsResolver = net.DefaultResolver

// CheckDeliverability inspects MX, SPF, DKIM, DMARC, and PTR DNS records for
// domain and reports whether dnsMgr manages the domain's PowerDNS zone.
func (s *Service) CheckDeliverability(ctx context.Context, domain string, dnsMgr *dns.Manager) (DeliverabilityReport, error) {
	normalized, err := sites.ValidateDomain(domain)
	if err != nil {
		return DeliverabilityReport{}, err
	}

	dnsManaged := isZoneManaged(ctx, dnsMgr, normalized)

	lookupCtx, cancel := context.WithTimeout(ctx, deliverabilityTimeout)
	defer cancel()

	checks := []DeliverabilityCheck{
		s.checkMX(lookupCtx, normalized, dnsManaged),
		checkSPF(lookupCtx, normalized, dnsManaged),
		s.checkDKIM(lookupCtx, normalized, dnsManaged),
		checkDMARC(lookupCtx, normalized, dnsManaged),
		s.checkPTR(lookupCtx, dnsMgr),
	}

	return DeliverabilityReport{
		Domain:     normalized,
		Score:      computeScore(checks),
		Checks:     checks,
		DNSManaged: dnsManaged,
	}, nil
}

// AutoFixDeliverability adds missing MX, SPF, DKIM, and DMARC records into
// PowerDNS when dnsMgr manages the domain's zone.
func (s *Service) AutoFixDeliverability(ctx context.Context, domain string, dnsMgr *dns.Manager) (DeliverabilityReport, error) {
	if s.cfg.DryRun {
		return DeliverabilityReport{}, dryRunErr()
	}

	normalized, err := sites.ValidateDomain(domain)
	if err != nil {
		return DeliverabilityReport{}, err
	}
	if dnsMgr == nil {
		return DeliverabilityReport{}, apierr.BadRequest("dns_not_managed", "DNS manager is not configured")
	}

	zones, err := dnsMgr.Zones(ctx)
	if err != nil {
		return DeliverabilityReport{}, err
	}
	if !zonesContain(zones, normalized) {
		return DeliverabilityReport{}, apierr.Conflict("dns_not_managed", fmt.Sprintf("zone %s is not managed by PowerDNS", normalized))
	}

	report, err := s.CheckDeliverability(ctx, normalized, dnsMgr)
	if err != nil {
		return DeliverabilityReport{}, err
	}

	fixed := make([]string, 0, 4)
	for _, chk := range report.Checks {
		if !chk.Fixable || chk.Status != "fail" {
			continue
		}
		switch chk.Name {
		case "mx":
			host := strings.TrimSpace(s.cfg.MailHostname)
			if host == "" {
				continue
			}
			if _, addErr := dnsMgr.AddRecord(ctx, normalized, "@", "MX", "10 "+host, dnsRecordTTL); addErr != nil {
				return DeliverabilityReport{}, addErr
			}
			fixed = append(fixed, "mx")
		case "spf":
			if _, addErr := dnsMgr.AddRecord(ctx, normalized, "@", "TXT", spfPreset, dnsRecordTTL); addErr != nil {
				return DeliverabilityReport{}, addErr
			}
			fixed = append(fixed, "spf")
		case "dkim":
			dkimTXT, keyErr := s.ensureDKIMKey(normalized)
			if keyErr != nil {
				return DeliverabilityReport{}, apierr.Internal(fmt.Sprintf("generate DKIM key: %v", keyErr))
			}
			if _, addErr := dnsMgr.AddRecord(ctx, normalized, dkimSelector+"._domainkey", "TXT", dkimTXT, dnsRecordTTL); addErr != nil {
				return DeliverabilityReport{}, addErr
			}
			fixed = append(fixed, "dkim")
		case "dmarc":
			if _, addErr := dnsMgr.AddRecord(ctx, normalized, "_dmarc", "TXT", dmarcDefaultPolicy, dnsRecordTTL); addErr != nil {
				return DeliverabilityReport{}, addErr
			}
			fixed = append(fixed, "dmarc")
		}
	}

	if err := s.record(actionDeliverabilityFix, map[string]any{
		"domain": normalized,
		"fixed":  fixed,
	}); err != nil {
		return DeliverabilityReport{}, err
	}

	return s.CheckDeliverability(ctx, normalized, dnsMgr)
}

func isZoneManaged(ctx context.Context, dnsMgr *dns.Manager, domain string) bool {
	if dnsMgr == nil {
		return false
	}
	zonesCtx, cancel := context.WithTimeout(ctx, deliverabilityTimeout)
	defer cancel()
	zones, err := dnsMgr.Zones(zonesCtx)
	if err != nil {
		return false
	}
	return zonesContain(zones, domain)
}

func (s *Service) checkMX(ctx context.Context, domain string, dnsManaged bool) DeliverabilityCheck {
	mailHost := strings.TrimSpace(strings.TrimSuffix(s.cfg.MailHostname, "."))
	expected := "10 " + mailHost
	if mailHost == "" {
		expected = "10 mail." + domain
	}

	mxs, err := activeResolver.LookupMX(ctx, domain)
	if err != nil || len(mxs) == 0 {
		return DeliverabilityCheck{
			Name:     "mx",
			Status:   "fail",
			Detail:   "No MX record found for domain",
			Expected: expected,
			Fixable:  dnsManaged && mailHost != "",
		}
	}

	actualParts := make([]string, 0, len(mxs))
	matchesHost := mailHost == ""
	for _, mx := range mxs {
		host := strings.TrimSuffix(mx.Host, ".")
		actualParts = append(actualParts, fmt.Sprintf("%d %s", mx.Pref, host))
		if mailHost != "" && strings.EqualFold(host, mailHost) {
			matchesHost = true
		}
	}
	actual := strings.Join(actualParts, ", ")

	if !matchesHost {
		return DeliverabilityCheck{
			Name:     "mx",
			Status:   "warn",
			Detail:   fmt.Sprintf("MX record points to %s instead of %s", actual, mailHost),
			Expected: expected,
			Actual:   actual,
			Fixable:  false,
		}
	}

	return DeliverabilityCheck{
		Name:     "mx",
		Status:   "pass",
		Detail:   fmt.Sprintf("MX record configured (%s)", actual),
		Expected: expected,
		Actual:   actual,
		Fixable:  false,
	}
}

func checkSPF(ctx context.Context, domain string, dnsManaged bool) DeliverabilityCheck {
	txts, err := activeResolver.LookupTXT(ctx, domain)
	if err == nil {
		for _, txt := range txts {
			trimmed := strings.TrimSpace(txt)
			lower := strings.ToLower(trimmed)
			if !strings.HasPrefix(lower, "v=spf1") {
				continue
			}
			if strings.Contains(lower, "+all") || strings.Contains(lower, "?all") {
				return DeliverabilityCheck{
					Name:     "spf",
					Status:   "warn",
					Detail:   "SPF record found but uses a permissive all mechanism",
					Expected: spfPreset,
					Actual:   trimmed,
					Fixable:  false,
				}
			}
			return DeliverabilityCheck{
				Name:     "spf",
				Status:   "pass",
				Detail:   "Valid SPF record found",
				Expected: spfPreset,
				Actual:   trimmed,
				Fixable:  false,
			}
		}
	}

	return DeliverabilityCheck{
		Name:     "spf",
		Status:   "fail",
		Detail:   "No SPF (v=spf1) TXT record found",
		Expected: spfPreset,
		Fixable:  dnsManaged,
	}
}

func (s *Service) checkDKIM(ctx context.Context, domain string, dnsManaged bool) DeliverabilityCheck {
	expected := "v=DKIM1; k=rsa; p=..."
	if info, err := s.DKIMStatus(domain); err == nil && info.Enabled && info.DNSRecord != "" {
		expected = info.DNSRecord
	}

	selectors := []string{dkimSelector, "default", "mail"}
	for _, sel := range selectors {
		qname := sel + "._domainkey." + domain
		txts, err := activeResolver.LookupTXT(ctx, qname)
		if err != nil {
			continue
		}
		for _, txt := range txts {
			trimmed := strings.TrimSpace(txt)
			lower := strings.ToLower(trimmed)
			if strings.Contains(lower, "v=dkim1") || strings.Contains(lower, "p=") {
				return DeliverabilityCheck{
					Name:     "dkim",
					Status:   "pass",
					Detail:   fmt.Sprintf("DKIM TXT record found at %s", qname),
					Expected: expected,
					Actual:   trimmed,
					Fixable:  false,
				}
			}
		}
	}

	return DeliverabilityCheck{
		Name:     "dkim",
		Status:   "fail",
		Detail:   fmt.Sprintf("No DKIM TXT record found (checked %s, default, mail selectors)", dkimSelector),
		Expected: expected,
		Fixable:  dnsManaged,
	}
}

func checkDMARC(ctx context.Context, domain string, dnsManaged bool) DeliverabilityCheck {
	qname := "_dmarc." + domain
	txts, err := activeResolver.LookupTXT(ctx, qname)
	if err == nil {
		for _, txt := range txts {
			trimmed := strings.TrimSpace(txt)
			lower := strings.ToLower(trimmed)
			if !strings.HasPrefix(lower, "v=dmarc1") {
				continue
			}
			if strings.Contains(lower, "p=none") {
				return DeliverabilityCheck{
					Name:     "dmarc",
					Status:   "warn",
					Detail:   "DMARC record found with p=none (monitoring only)",
					Expected: dmarcDefaultPolicy,
					Actual:   trimmed,
					Fixable:  false,
				}
			}
			return DeliverabilityCheck{
				Name:     "dmarc",
				Status:   "pass",
				Detail:   "DMARC policy record found",
				Expected: dmarcDefaultPolicy,
				Actual:   trimmed,
				Fixable:  false,
			}
		}
	}

	return DeliverabilityCheck{
		Name:     "dmarc",
		Status:   "fail",
		Detail:   fmt.Sprintf("No DMARC TXT record found at %s", qname),
		Expected: dmarcDefaultPolicy,
		Fixable:  dnsManaged,
	}
}

func (s *Service) checkPTR(ctx context.Context, dnsMgr *dns.Manager) DeliverabilityCheck {
	ip := strings.TrimSpace(s.cfg.ServerIP)
	if ip == "" && dnsMgr != nil {
		ip = strings.TrimSpace(dnsMgr.GetNameservers(ctx).ServerIP)
	}
	expected := strings.TrimSpace(strings.TrimSuffix(s.cfg.MailHostname, "."))

	if ip == "" || ip == "127.0.0.1" || ip == "::1" {
		return DeliverabilityCheck{
			Name:     "ptr",
			Status:   "warn",
			Detail:   "Server outbound IP is not configured for public rDNS lookup",
			Expected: expected,
			Actual:   ip,
			Fixable:  false,
		}
	}

	names, err := activeResolver.LookupAddr(ctx, ip)
	if err != nil || len(names) == 0 {
		return DeliverabilityCheck{
			Name:     "ptr",
			Status:   "fail",
			Detail:   fmt.Sprintf("No PTR (rDNS) record found for %s", ip),
			Expected: expected,
			Fixable:  false,
		}
	}

	cleaned := make([]string, 0, len(names))
	matches := expected == ""
	for _, n := range names {
		h := strings.TrimSuffix(strings.TrimSpace(n), ".")
		if h == "" {
			continue
		}
		cleaned = append(cleaned, h)
		if expected != "" && strings.EqualFold(h, expected) {
			matches = true
		}
	}
	actual := strings.Join(cleaned, ", ")

	if !matches {
		return DeliverabilityCheck{
			Name:     "ptr",
			Status:   "warn",
			Detail:   fmt.Sprintf("PTR for %s resolves to %s (expected %s)", ip, actual, expected),
			Expected: expected,
			Actual:   actual,
			Fixable:  false,
		}
	}

	return DeliverabilityCheck{
		Name:     "ptr",
		Status:   "pass",
		Detail:   fmt.Sprintf("PTR record for %s resolves to %s", ip, actual),
		Expected: expected,
		Actual:   actual,
		Fixable:  false,
	}
}

func computeScore(checks []DeliverabilityCheck) int {
	score := 0
	for _, chk := range checks {
		switch chk.Status {
		case "pass":
			score += 20
		case "warn":
			score += 10
		}
	}
	return score
}
