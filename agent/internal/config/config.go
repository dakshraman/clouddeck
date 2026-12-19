// Package config loads agent configuration from environment variables.
package config

import (
	"fmt"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// Config holds the resolved agent settings.
type Config struct {
	Listen           string
	AuthToken        string
	AllowInsecureDev bool
	StateDir         string
	NginxSitesDir    string
	Webroot          string
	PHPBase          string
	LogDir           string
	PHPFpmSock       string
	MySQLBin         string
	MySQLRootUser    string
	MySQLRootPass    string
	MySQLHost        string
	MySQLPort        string
	DryRun           bool

	// v0.3 monitoring / service control
	NginxRestartCmd string
	NginxStopCmd    string
	NginxStartCmd   string
	// NginxReloadSettle makes the agent wait for old nginx workers to retire
	// after a reload so callers never see stale config. Off in test harnesses.
	NginxReloadSettle bool
	MySQLRestartCmd   string
	MySQLStopCmd      string
	MySQLStartCmd     string
	PHPFpmRestartCmd  string
	PHPFpmStopCmd     string
	PHPFpmStartCmd    string
	// RebootCmd reboots the whole host (AGENT_REBOOT_CMD).
	RebootCmd string
	// UpdateCmd runs a self-update (AGENT_UPDATE_CMD); the requested version,
	// when given, is appended as the last argument.
	UpdateCmd string

	// v0.3 DNS (PowerDNS via pdnsutil)
	PdnsUtilBin    string
	PdnsConfDir    string
	PdnsControlBin string
	Nameserver1    string // AGENT_NAMESERVER1
	Nameserver2    string // AGENT_NAMESERVER2
	ServerIP       string // AGENT_SERVER_IP

	// v0.3 backups
	BackupDir        string
	RcloneBin        string
	MySQLDumpBin     string
	TelegramBotToken string
	TelegramChatID   string
	TelegramAPI      string

	// v0.4 mail (file-backed; point these at the real MTA/Dovecot files)
	MailRoot         string // AGENT_MAIL_ROOT
	MailDomainsFile  string // AGENT_MAIL_DOMAINS_FILE
	MailUsersFile    string // AGENT_MAIL_USERS_FILE
	MailAliasesFile  string // AGENT_MAIL_ALIASES_FILE
	MailAutoreplyDir string // AGENT_MAIL_AUTOREPLY_DIR
	MailDkimDir      string // AGENT_MAIL_DKIM_DIR
	MailVhostsDir    string // AGENT_MAIL_VHOSTS_DIR
	MailReloadCmd    string // AGENT_MAIL_RELOAD_CMD (full argv, space-separated; empty = no reload)
	MailHostname     string // AGENT_MAIL_HOSTNAME (used as MX target)

	// v0.4 site operations
	PHPSockMap string // AGENT_PHP_SOCK_MAP: "8.3=/tmp/php-cgi-83.sock,8.4=/tmp/php-cgi-84.sock"
	CronDir    string // AGENT_CRON_DIR (site cron fragments)

	// v0.5 FTP accounts (pure-ftpd passwd file)
	FTPPasswdFile string // AGENT_FTP_PASSWD_FILE
	FTPRunAs      string // AGENT_FTP_RUNAS (unix user owning FTP home dirs)
	FTPReloadCmd  string // AGENT_FTP_RELOAD_CMD (e.g. pure-pw mkdb)

	// v0.5 hosting user: owner of webroots the agent creates
	WebRunAs string // AGENT_WEB_RUNAS (empty = leave ownership untouched)

	// v0.5 web terminal
	TermUser  string // AGENT_TERM_USER (unix user the shell runs as)
	TermShell string // AGENT_TERM_SHELL

	// v0.5 SSH key management
	SSHKeysFile  string // AGENT_SSH_KEYS_FILE (authorized_keys)
	SSHKeyDir    string // AGENT_SSH_KEY_DIR (generated keypairs)
	SSHConfig    string // AGENT_SSH_CONFIG (sshd_config, for the Port)
	SSHKeygenBin string // AGENT_SSH_KEYGEN_BIN
	ChpasswdBin  string // AGENT_CHPASSWD_BIN (login password helper, default chpasswd)

	// Runtime install/uninstall overrides (empty = built-in flow); the exact
	// version is appended as the last argument.
	NodeInstallCmd   string // AGENT_NODE_INSTALL_CMD
	PHPInstallCmd    string // AGENT_PHP_INSTALL_CMD
	NodeUninstallCmd string // AGENT_NODE_UNINSTALL_CMD
	PHPUninstallCmd  string // AGENT_PHP_UNINSTALL_CMD

	// v0.5 phpMyAdmin + WAF
	PHPMYADMINDir        string // AGENT_PHPMYADMIN_DIR (aaPanel-style install root)
	PHPMYADMINVersionURL string // AGENT_PHPMYADMIN_VERSION_URL (latest-release JSON)
	PHPMYADMINDistBase   string // AGENT_PHPMYADMIN_DIST_BASE (official tarball base)
	PHPMYADMINPHPBin     string // AGENT_PHPMYADMIN_PHP_BIN (CLI used by the built-in server)
	PHPMYADMINRunAs      string // AGENT_PHPMYADMIN_RUNAS (service user)
	PHPMYADMINStateDir   string // AGENT_PHPMYADMIN_STATE_DIR (sessions, temp, DB credentials)
	PHPMYADMINUnitDir    string // AGENT_PHPMYADMIN_UNIT_DIR (systemd unit directory)
	PHPMYADMINPort       int    // AGENT_PHPMYADMIN_PORT (0 = pick a free port)
	NginxBin             string // AGENT_NGINX_BIN (used for -V module detection)
	ModsecConf           string // AGENT_MODSEC_CONF (rules file when the module exists)

	// v0.6 application hosting (Node/Python/Go/Ruby/custom)
	AppSupervisor string // AGENT_APP_SUPERVISOR: systemd (default), pm2 or supervisor
	AppUnitDir    string // AGENT_APP_UNIT_DIR: systemd unit directory
	SupConfDir    string // AGENT_APP_SUPERVISOR_DIR: supervisord conf.d directory
	AppLogDir     string // AGENT_APP_LOG_DIR: app stdout/stderr logs
	AppCPUQuota   string // AGENT_APP_CPU_QUOTA: systemd CPUQuota value
	AppMemoryMax  string // AGENT_APP_MEMORY_MAX: systemd MemoryMax value
	AppTasksMax   string // AGENT_APP_TASKS_MAX: systemd TasksMax value

	// Panel SSL and reverse proxy configuration
	PanelEnvFile      string // AGENT_PANEL_ENV_FILE (/etc/clouddeck/panel.env)
	PanelSSLDir       string // AGENT_PANEL_SSL_DIR (/etc/clouddeck/ssl)
	PanelNginxConf    string // AGENT_PANEL_NGINX_CONF (/etc/nginx/conf.d/clouddeck-panel.conf)
	PanelRestartCmd   string // AGENT_PANEL_RESTART_CMD (systemctl restart clouddeck-panel)
	PanelPort         int    // AGENT_PANEL_PORT (2083)
	PanelInternalPort int    // AGENT_PANEL_INTERNAL_PORT (2082)
}

// Load reads the environment and applies documented defaults.
func Load() (Config, error) {
	homeDir, _ := os.UserHomeDir()
	defaultWebroot := "/www/wwwroot"
	defaultBackupDir := "/var/lib/clouddeck/backups"
	if runtime.GOOS == "darwin" && homeDir != "" {
		defaultWebroot = filepath.Join(homeDir, "Sites")
		defaultBackupDir = filepath.Join(homeDir, ".clouddeck", "data", "agent", "backups")
	}

	cfg := Config{
		Listen:           env("AGENT_LISTEN", "127.0.0.1:9090"),
		AuthToken:        strings.TrimSpace(os.Getenv("AGENT_AUTH_TOKEN")),
		AllowInsecureDev: envBool("AGENT_ALLOW_INSECURE_DEV", false),
		StateDir:         env("AGENT_STATE_DIR", "./data"),
		NginxSitesDir:    env("AGENT_NGINX_SITES_DIR", "/etc/nginx/conf.d"),
		Webroot:          env("AGENT_WEBROOT", defaultWebroot),
		PHPBase:          env("AGENT_PHP_BASE", "/etc/php"),
		LogDir:           env("AGENT_LOG_DIR", "/var/log/nginx"),
		PHPFpmSock:       env("AGENT_PHP_FPM_SOCK", "/run/php/php{{version}}-fpm.sock"),
		MySQLBin:         env("AGENT_MYSQL_BIN", "mysql"),
		MySQLRootUser:    env("AGENT_MYSQL_ROOT_USER", "root"),
		MySQLRootPass:    env("AGENT_MYSQL_ROOT_PASSWORD", ""),
		MySQLHost:        env("AGENT_MYSQL_HOST", ""),
		MySQLPort:        env("AGENT_MYSQL_PORT", ""),

		NginxRestartCmd:   env("AGENT_NGINX_RESTART_CMD", ""),
		NginxStopCmd:      env("AGENT_NGINX_STOP_CMD", ""),
		NginxStartCmd:     env("AGENT_NGINX_START_CMD", ""),
		MySQLRestartCmd:   env("AGENT_MYSQL_RESTART_CMD", ""),
		MySQLStopCmd:      env("AGENT_MYSQL_STOP_CMD", ""),
		MySQLStartCmd:     env("AGENT_MYSQL_START_CMD", ""),
		PHPFpmRestartCmd:  env("AGENT_PHP_FPM_RESTART_CMD", ""),
		PHPFpmStopCmd:     env("AGENT_PHP_FPM_STOP_CMD", ""),
		PHPFpmStartCmd:    env("AGENT_PHP_FPM_START_CMD", ""),
		RebootCmd:         env("AGENT_REBOOT_CMD", "systemctl reboot"),
		UpdateCmd:         env("AGENT_UPDATE_CMD", "clouddeck update"),
		NginxReloadSettle: envBool("AGENT_NGINX_RELOAD_SETTLE", true),

		PdnsUtilBin:    env("AGENT_PDNSUTIL_BIN", "pdnsutil"),
		PdnsConfDir:    env("AGENT_PDNS_CONF_DIR", "/etc/powerdns"),
		PdnsControlBin: env("AGENT_PDNS_CONTROL_BIN", "pdns_control"),

		BackupDir:        env("AGENT_BACKUP_DIR", defaultBackupDir),
		RcloneBin:        env("AGENT_RCLONE_BIN", "rclone"),
		MySQLDumpBin:     env("AGENT_MYSQLDUMP_BIN", "mysqldump"),
		TelegramBotToken: env("AGENT_TELEGRAM_BOT_TOKEN", ""),
		TelegramChatID:   env("AGENT_TELEGRAM_CHAT_ID", ""),
		TelegramAPI:      env("AGENT_TELEGRAM_API", "https://api.telegram.org"),
	}

	// v0.4 mail: defaults derive from AGENT_MAIL_ROOT (which itself defaults
	// under the state dir), so one env var relocates the whole mail state.
	mailRoot := env("AGENT_MAIL_ROOT", filepath.Join(cfg.StateDir, "mail"))
	cfg.MailRoot = mailRoot
	cfg.MailDomainsFile = env("AGENT_MAIL_DOMAINS_FILE", filepath.Join(mailRoot, "domains"))
	cfg.MailUsersFile = env("AGENT_MAIL_USERS_FILE", filepath.Join(mailRoot, "users"))
	cfg.MailAliasesFile = env("AGENT_MAIL_ALIASES_FILE", filepath.Join(mailRoot, "aliases"))
	cfg.MailAutoreplyDir = env("AGENT_MAIL_AUTOREPLY_DIR", filepath.Join(mailRoot, "autoreply"))
	cfg.MailDkimDir = env("AGENT_MAIL_DKIM_DIR", filepath.Join(mailRoot, "dkim"))
	cfg.MailVhostsDir = env("AGENT_MAIL_VHOSTS_DIR", filepath.Join(mailRoot, "vhosts"))
	cfg.MailReloadCmd = env("AGENT_MAIL_RELOAD_CMD", "")
	host, _ := os.Hostname()
	host = strings.TrimSpace(host)
	cfg.MailHostname = env("AGENT_MAIL_HOSTNAME", host)

	defaultDomain := host
	if defaultDomain == "" || strings.EqualFold(defaultDomain, "localhost") {
		defaultDomain = "clouddeck.local"
	}
	cfg.Nameserver1 = env("AGENT_NAMESERVER1", "ns1."+defaultDomain)
	cfg.Nameserver2 = env("AGENT_NAMESERVER2", "ns2."+defaultDomain)
	if ip := strings.TrimSpace(os.Getenv("AGENT_SERVER_IP")); ip != "" {
		cfg.ServerIP = ip
	} else {
		cfg.ServerIP = discoverServerIP()
	}

	// v0.4 site operations
	cfg.PHPSockMap = env("AGENT_PHP_SOCK_MAP", "")
	cfg.CronDir = env("AGENT_CRON_DIR", "/etc/cron.d")

	defaultUser := "clouddeck"
	defaultShell := "/bin/bash"
	defaultSSHKeysFile := "/root/.ssh/authorized_keys"
	defaultSSHKeyDir := "/root/.ssh/clouddeck-keys"
	if runtime.GOOS == "darwin" {
		if u := os.Getenv("USER"); validRunAs(u) {
			defaultUser = u
		}
		if sh := strings.TrimSpace(os.Getenv("SHELL")); sh != "" {
			defaultShell = sh
		} else {
			defaultShell = "/bin/zsh"
		}
		if homeDir != "" {
			defaultSSHKeysFile = filepath.Join(homeDir, ".ssh", "authorized_keys")
			defaultSSHKeyDir = filepath.Join(homeDir, ".ssh", "clouddeck-keys")
		}
	}

	// v0.5 FTP accounts
	cfg.FTPPasswdFile = env("AGENT_FTP_PASSWD_FILE", filepath.Join(cfg.StateDir, "ftp", "passwd"))
	cfg.FTPRunAs = env("AGENT_FTP_RUNAS", defaultUser)
	cfg.FTPReloadCmd = env("AGENT_FTP_RELOAD_CMD", "")

	// v0.5 hosting user (webroot ownership)
	cfg.WebRunAs = env("AGENT_WEB_RUNAS", "")

	// v0.5 web terminal
	cfg.TermUser = env("AGENT_TERM_USER", defaultUser)
	cfg.TermShell = env("AGENT_TERM_SHELL", defaultShell)

	// v0.5 SSH key management
	cfg.SSHKeysFile = env("AGENT_SSH_KEYS_FILE", defaultSSHKeysFile)
	cfg.SSHKeyDir = env("AGENT_SSH_KEY_DIR", defaultSSHKeyDir)
	cfg.SSHConfig = env("AGENT_SSH_CONFIG", "/etc/ssh/sshd_config")
	cfg.SSHKeygenBin = env("AGENT_SSH_KEYGEN_BIN", "ssh-keygen")
	cfg.ChpasswdBin = env("AGENT_CHPASSWD_BIN", "chpasswd")
	cfg.NodeInstallCmd = env("AGENT_NODE_INSTALL_CMD", "")
	cfg.PHPInstallCmd = env("AGENT_PHP_INSTALL_CMD", "")
	cfg.NodeUninstallCmd = env("AGENT_NODE_UNINSTALL_CMD", "")
	cfg.PHPUninstallCmd = env("AGENT_PHP_UNINSTALL_CMD", "")

	// v0.5 phpMyAdmin + WAF
	defaultPMADir := "/www/server/phpmyadmin"
	defaultPMARunAs := "www-data"
	defaultPMAStateDir := "/var/lib/clouddeck-phpmyadmin"
	defaultPMAUnitDir := "/etc/systemd/system"
	if runtime.GOOS == "darwin" {
		defaultPMADir = filepath.Join(cfg.StateDir, "phpmyadmin")
		defaultPMAStateDir = filepath.Join(cfg.StateDir, "phpmyadmin-state")
		if u := os.Getenv("USER"); validRunAs(u) {
			defaultPMARunAs = u
		} else {
			defaultPMARunAs = "_www"
		}
		if homeDir != "" {
			defaultPMAUnitDir = filepath.Join(homeDir, "Library", "LaunchAgents")
		} else {
			defaultPMAUnitDir = "/Library/LaunchAgents"
		}
	}

	cfg.PHPMYADMINDir = env("AGENT_PHPMYADMIN_DIR", defaultPMADir)
	cfg.PHPMYADMINVersionURL = env("AGENT_PHPMYADMIN_VERSION_URL", "https://www.phpmyadmin.net/home_page/version.json")
	cfg.PHPMYADMINDistBase = env("AGENT_PHPMYADMIN_DIST_BASE", "https://files.phpmyadmin.net/phpMyAdmin")
	cfg.PHPMYADMINPHPBin = env("AGENT_PHPMYADMIN_PHP_BIN", "php")
	cfg.PHPMYADMINRunAs = env("AGENT_PHPMYADMIN_RUNAS", defaultPMARunAs)
	cfg.PHPMYADMINStateDir = env("AGENT_PHPMYADMIN_STATE_DIR", defaultPMAStateDir)
	cfg.PHPMYADMINUnitDir = env("AGENT_PHPMYADMIN_UNIT_DIR", defaultPMAUnitDir)
	if raw := strings.TrimSpace(os.Getenv("AGENT_PHPMYADMIN_PORT")); raw != "" {
		port, err := strconv.Atoi(raw)
		if err != nil || port < 0 || port > 65535 {
			return Config{}, fmt.Errorf("AGENT_PHPMYADMIN_PORT: %q is not a port number", raw)
		}
		cfg.PHPMYADMINPort = port
	}
	if !validRunAs(cfg.PHPMYADMINRunAs) {
		return Config{}, fmt.Errorf("AGENT_PHPMYADMIN_RUNAS contains unsupported characters")
	}
	cfg.NginxBin = env("AGENT_NGINX_BIN", "nginx")
	cfg.ModsecConf = env("AGENT_MODSEC_CONF", "/etc/nginx/modsec/clouddeck.conf")

	// v0.6 application hosting (Node/Python/Go/Ruby/custom)
	cfg.AppSupervisor = env("AGENT_APP_SUPERVISOR", "systemd")
	cfg.AppUnitDir = env("AGENT_APP_UNIT_DIR", "/etc/systemd/system")
	cfg.SupConfDir = env("AGENT_APP_SUPERVISOR_DIR", "/etc/supervisor/conf.d")
	cfg.AppLogDir = env("AGENT_APP_LOG_DIR", filepath.Join(cfg.StateDir, "logs", "apps"))
	cfg.AppCPUQuota = env("AGENT_APP_CPU_QUOTA", "200%")
	cfg.AppMemoryMax = env("AGENT_APP_MEMORY_MAX", "512M")
	cfg.AppTasksMax = env("AGENT_APP_TASKS_MAX", "256")
	for key, value := range map[string]string{
		"AGENT_APP_CPU_QUOTA":  cfg.AppCPUQuota,
		"AGENT_APP_MEMORY_MAX": cfg.AppMemoryMax,
		"AGENT_APP_TASKS_MAX":  cfg.AppTasksMax,
	} {
		if !validUnitValue(value) {
			return Config{}, fmt.Errorf("%s contains unsupported characters", key)
		}
	}

	// Panel SSL
	cfg.PanelEnvFile = env("AGENT_PANEL_ENV_FILE", "/etc/clouddeck/panel.env")
	cfg.PanelSSLDir = env("AGENT_PANEL_SSL_DIR", "/etc/clouddeck/ssl")
	cfg.PanelNginxConf = env("AGENT_PANEL_NGINX_CONF", filepath.Join(cfg.NginxSitesDir, "clouddeck-panel.conf"))
	cfg.PanelRestartCmd = env("AGENT_PANEL_RESTART_CMD", "systemctl restart clouddeck-panel")
	cfg.PanelPort = 2083
	if raw := strings.TrimSpace(os.Getenv("AGENT_PANEL_PORT")); raw != "" {
		port, err := strconv.Atoi(raw)
		if err != nil || port <= 0 || port > 65535 {
			return Config{}, fmt.Errorf("AGENT_PANEL_PORT: %q is not a port number", raw)
		}
		cfg.PanelPort = port
	}
	cfg.PanelInternalPort = 2082
	if raw := strings.TrimSpace(os.Getenv("AGENT_PANEL_INTERNAL_PORT")); raw != "" {
		port, err := strconv.Atoi(raw)
		if err != nil || port <= 0 || port > 65535 {
			return Config{}, fmt.Errorf("AGENT_PANEL_INTERNAL_PORT: %q is not a port number", raw)
		}
		cfg.PanelInternalPort = port
	}

	if raw := strings.TrimSpace(os.Getenv("AGENT_DRY_RUN")); raw != "" {
		dryRun, err := strconv.ParseBool(raw)
		if err != nil {
			return Config{}, fmt.Errorf("AGENT_DRY_RUN: %q is not a boolean", raw)
		}
		cfg.DryRun = dryRun
	}
	if cfg.AuthToken == "" && !cfg.DryRun && !cfg.AllowInsecureDev {
		return Config{}, fmt.Errorf("AGENT_AUTH_TOKEN is required unless AGENT_DRY_RUN=true or AGENT_ALLOW_INSECURE_DEV=true")
	}
	return cfg, nil
}

func env(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

// envBool parses the usual spellings of a boolean environment variable.
func envBool(key string, fallback bool) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(key))) {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	}
	return fallback
}

// validUnitValue guards the systemd resource-limit strings: unit values are
// written into the generated unit file unquoted, so only systemd's own value
// alphabet may pass.
func validUnitValue(value string) bool {
	if value == "" {
		return false
	}
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') ||
			(r >= '0' && r <= '9') || strings.ContainsRune("%./_-", r) {
			continue
		}
		return false
	}
	return true
}

// validRunAs guards the phpMyAdmin service user written into User=.
func validRunAs(value string) bool {
	if value == "" {
		return false
	}
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') ||
			(r >= '0' && r <= '9') || r == '_' || r == '-' {
			continue
		}
		return false
	}
	return true
}

// discoverServerIP attempts to find the outbound or interface IP, defaulting to 127.0.0.1.
func discoverServerIP() string {
	conn, err := net.DialTimeout("udp", "8.8.8.8:80", 500*time.Millisecond)
	if err == nil {
		defer conn.Close()
		if udpAddr, ok := conn.LocalAddr().(*net.UDPAddr); ok && udpAddr.IP != nil {
			if !udpAddr.IP.IsLoopback() && !udpAddr.IP.IsUnspecified() {
				return udpAddr.IP.String()
			}
		}
	}
	ifaces, err := net.Interfaces()
	if err == nil {
		for _, iface := range ifaces {
			if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
				continue
			}
			addrs, err := iface.Addrs()
			if err != nil {
				continue
			}
			for _, addr := range addrs {
				var ip net.IP
				switch v := addr.(type) {
				case *net.IPNet:
					ip = v.IP
				case *net.IPAddr:
					ip = v.IP
				}
				if ip != nil && !ip.IsLoopback() && !ip.IsUnspecified() {
					if ip4 := ip.To4(); ip4 != nil {
						return ip4.String()
					}
				}
			}
		}
	}
	return "127.0.0.1"
}
