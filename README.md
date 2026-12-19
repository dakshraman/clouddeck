<p align="center">
  <a href="https://clouddeck.dakshraman.in">
    <img src="site/assets/banner.jpg" alt="CloudDeck — Open-source hosting for your own server" width="100%" />
  </a>
</p>

<p align="center">
  Publish websites, manage databases and set up email on your Linux server.<br />
  Develop locally on macOS or Windows with the same hosting panel.
</p>

<p align="center">
  <a href="https://github.com/dakshraman/clouddeck/releases"><img src="https://img.shields.io/github/v/release/dakshraman/clouddeck?style=flat-square&color=74b8cc" alt="Latest Release" /></a>
  <a href="https://github.com/dakshraman/clouddeck/stargazers"><img src="https://img.shields.io/github/stars/dakshraman/clouddeck?style=flat-square&color=74b8cc" alt="GitHub Stars" /></a>
  <a href="#license"><img src="https://img.shields.io/badge/license-Open%20Source-74b8cc?style=flat-square" alt="License" /></a>
</p>

<p align="center">
  <a href="https://www.opensourcealternatives.to"><img src="https://www.opensourcealternatives.to/badge-osa.svg" alt="As seen on Open Source Alternatives"></a>
</p>

<p align="center">
  <a href="https://clouddeck.dakshraman.in">Website</a> ·
  <a href="#installation">Installation</a> ·
  <a href="#local-development">Local Dev</a> ·
  <a href="#comparison">Comparison</a> ·
  <a href="docs/">Docs</a> ·
  <a href="docs/api.md">API</a> ·
  <a href="docs/architecture.md">Architecture</a> ·
  <a href="SECURITY.md">Security</a>
</p>

---

## Installation

CloudDeck uses a single cross-platform installer that detects Linux, macOS, or Windows WSL 2 and launches an interactive profile selector.

### Linux & macOS

```bash
# Linux (root required)
curl -fsSL https://clouddeck.dakshraman.in/install.sh | sudo bash

# macOS (Apple Silicon & Intel)
curl -fsSL https://clouddeck.dakshraman.in/install.sh | bash
```

Fallback via GitHub Releases:

```bash
curl -fsSL https://github.com/dakshraman/clouddeck/releases/latest/download/install.sh | sudo bash
```

Unattended / CI mode (installs the recommended profile without prompts):

```bash
curl -fsSL https://clouddeck.dakshraman.in/install.sh | sudo bash -s -- --yes
```

### Windows 10 & 11 (WSL 2)

Run in PowerShell:

```powershell
irm https://clouddeck.dakshraman.in/install.ps1 | iex
```

### Installation Profiles

The installer lets you pick a profile or toggle individual components:

- **Recommended Full LEMP Stack (Default):** Next.js 16 Panel, Go Agent, CLI, Nginx, MariaDB, Multi-PHP (8.1–8.4), Node.js 22 LTS, Postfix/Dovecot, PowerDNS, ModSecurity WAF + OWASP CRS, and Fail2ban.
- **Fast Core Development Suite (~60s):** Panel, Agent, CLI, Nginx, MariaDB, PHP 8.4, and Node.js. Skips mail, DNS, and WAF.
- **Custom Component Selection:** Interactive checklist to toggle individual services.
- **Minimal Deck Only:** Panel, Agent, and CLI only.

On low-memory VPS instances (<2 GB RAM), the installer automatically provisions a 1 GB swapfile, uses `--no-install-recommends`, and downloads assets in parallel.

---

## Local Development

CloudDeck runs on macOS (Apple Silicon & Intel) and Windows (WSL 2) as a local LEMP suite—an alternative to XAMPP, WAMP, and MAMP with Nginx production parity and under 50 MB of idle RAM.

- **Windows (WSL 2):** Provisions Nginx, MariaDB, and multi-PHP in ~60 seconds with systemd enabled. Adds `clouddeck` to your Windows `PATH`, maps `C:\Sites` or `C:\Users\<user>\Projects` directly, and trusts the CloudDeck Root CA in Windows for HTTPS on `https://*.local`.
- **macOS:** Uses native `arm64`/`x86_64` binaries with Homebrew (`nginx`, `mariadb`, `php`, `node`), managed via `launchctl` and `brew services`. Automatically imports the Root CA into System Keychain for trusted HTTPS in Safari and Chrome.

Read [docs/local-development.md](docs/local-development.md) for the full guide.

---

## Why CloudDeck

Traditional panels like cPanel charge $30–$60+/mo per server and consume 1.5 GB+ of RAM at idle. Other open-source panels often run their web interfaces directly as root, exposing the host to RCE vulnerabilities. Container-only PaaS tools work well for Docker apps but lack native bare-metal LEMP, multi-PHP coexistence, email, and authoritative DNS.

CloudDeck takes a different approach:

- **Free and open source:** No per-server licensing fees or paywalled features.
- **Under 50 MB idle RAM:** Runs on a 1 GB VPS without memory pressure.
- **Zero-root web layer:** The Next.js 16 panel runs as an unprivileged `clouddeck` user. A privileged Go daemon listens strictly on `127.0.0.1:9090`, accepting token-authenticated typed requests with no shell string execution (`no sh -c`).
- **Bare-metal LEMP:** Nginx virtual hosts with isolated PHP-FPM sockets (8.1, 8.2, 8.3, 8.4) and zero container overhead.

---

## Comparison

| Feature | CloudDeck | cPanel / WHM | aaPanel / CyberPanel | Coolify |
| :--- | :--- | :--- | :--- | :--- |
| **Monthly Cost** | $0 (Open Source) | $30–$60+/mo | Freemium ($15–$25/mo Pro) | $0 self-hosted |
| **Security Model** | Unprivileged UI + localhost Go daemon | Root Perl/CGI (`whostmgrd`) | Web app runs as root | Docker PaaS (`docker.sock`) |
| **Idle Memory** | < 50 MB | 1.0 – 2.0+ GB | 400 – 800 MB | 500 MB – 1.0 GB |
| **Web & PHP** | Nginx + Multi PHP-FPM (8.1–8.4) | Apache / LiteSpeed | Nginx / Apache / OLS | Dockerized PHP |
| **App Runtimes** | Node.js, Python, Go, Ruby, custom | Passenger (extra fee) | Limited plugins | Docker / Nixpacks |
| **Mail Server** | Postfix + Dovecot + DKIM/SPF/DMARC | Exim + Dovecot | Paid plugin / CyberPanel | None |
| **Authoritative DNS** | PowerDNS (SQLite) | BIND | Plugins | None |
| **Panel SSL** | 1-click IP SANs or Let's Encrypt | AutoSSL (domains only) | Self-signed / Let's Encrypt | Traefik (domains only) |
| **2FA** | Built-in TOTP + recovery codes | Built-in TOTP | Plugin | Built-in 2FA |

---

## Core Features

### Websites, 1-Click Apps & SSL
- Manage Nginx virtual hosts under `/www/wwwroot` with per-site PHP-FPM versions (8.1–8.4), subdomains, redirects, CIDR IP blocking, and live log streaming.
- **1-Click Apps:** Provision WordPress, Laravel, Next.js, Django, Flask, Docker, and Spring Boot with automated database setup, environment configuration, and Git/CI/CD webhook deployments.
- **Let's Encrypt & Panel SSL:** Automated certbot renewals for sites, plus 1-click panel TLS on port 2083 (with IP SANs for raw IP access or Let's Encrypt for domains).
- **In-Panel Preview & Tunnels:** Preview custom local domains (`.local`, `.test`, `.ss`) directly in the panel or expose temporary public HTTPS URLs.

### Polyglot App Hosting
- Deploy **Node.js**, **Python**, **Go**, **Ruby**, **PHP**, and custom binaries with automatic port allocation and Nginx reverse proxying.
- Process supervision via **systemd** (default), **PM2**, or **supervisord** (`AGENT_APP_SUPERVISOR`), with per-app environment variables and live logs.

### Databases & phpMyAdmin
- Manage MariaDB/MySQL databases, users, and grants from the UI.
- 1-click phpMyAdmin installation with database-scoped deep links (hides system schemas) and 1-click `.sql` / `.sql.gz` export and restore.

### Mail & DNS
- **Production Mail:** Postfix + Dovecot stack with mailboxes, quotas, forwarders, autoresponders, and RSA-2048 DKIM key generation.
- **PowerDNS:** Authoritative nameserver with SQLite backend. Publishes A, AAAA, CNAME, MX, TXT, NS, SRV, CAA, and mail verification records (SPF, DKIM, DMARC) in one click.

### Fleet & Site Doctor
- **Fleet:** Manage and monitor multiple CloudDeck servers from a unified view.
- **Site Doctor:** Automated diagnostics for site health, Nginx/PHP-FPM configuration, SSL status, and common permission or port issues.

### Backups, Files & Terminal
- **Backups:** Dual-mode `.zip` (and legacy `.tar.gz`/`.sql.gz`) backups for site files and databases, with local PC download/upload restore and server-side 1-click restore, verified with SHA-256 checksums.
- **File Manager & FTP:** Tree explorer, syntax-highlighted code editor, `chmod` dialog, archive compression/extraction, and `pure-ftpd` accounts.
- **Web Terminal:** PTY-backed `xterm.js` terminal with automatic `clouddeck` sudoers synchronization and SSH key management.

### Security & Monitoring
- **Firewall & WAF:** Manage UFW or `firewalld` rules, inspect `fail2ban` jails and unban IPs, and toggle ModSecurity + OWASP CRS per site.
- **2FA & Audit Logs:** RFC 6238 TOTP with QR codes and 8 recovery codes. Every mutating API request is appended to `/var/lib/clouddeck/audit.jsonl`.
- **Resource Monitoring:** Live CPU, RAM, disk, load averages, top processes, and service health probes.

---

## Architecture

CloudDeck splits the unprivileged web UI from the privileged host agent:

```
┌────────────────────────────────────────────────────────┐
│                        BROWSER                         │
└───────────────────────────┬────────────────────────────┘
                            │ HTTP(S) / Cookies
                            ▼
┌────────────────────────────────────────────────────────┐
│                   PANEL (Next.js 16)                   │
│         User: `clouddeck` (Unprivileged)               │
│         Port: 0.0.0.0:2083 (or 2082 behind SSL)        │
└───────────────────────────┬────────────────────────────┘
                            │ HTTP + Token (127.0.0.1)
                            ▼
┌────────────────────────────────────────────────────────┐
│                    AGENT (Go stdlib)                   │
│         Privileged Daemon (Root)                       │
│         Port: 127.0.0.1:9090 (Localhost only)          │
│         Exec: Typed arg arrays (NO sh -c)              │
│         Audit: /var/lib/clouddeck/audit.jsonl          │
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│                   HOST SYSTEM & STACK                  │
│   Nginx · PHP-FPM · MariaDB · certbot · PowerDNS       │
│   Postfix · Dovecot · systemd · UFW · fail2ban         │
└────────────────────────────────────────────────────────┘
```

---

## CLI Reference

Use `clouddeck help` to browse commands or request help for a specific task.
Help flags display usage without running the operation.

```bash
clouddeck site --help
clouddeck site create --help
clouddeck status --json             # Structured output for scripts
clouddeck version -q                # Version number only
NO_COLOR=1 clouddeck status         # Plain output without ANSI colors
```

The CLI switches wide tables to labeled records on narrow terminals.
Use `clouddeck security scan` for an agent report and `clouddeck fleet ping <node-id>`
to check a registered node. Both require access to the local agent.


```bash
# Service Control
clouddeck status                    # Check panel and agent status
sudo clouddeck restart              # Restart panel and agent
sudo clouddeck restart panel        # Restart panel only
sudo clouddeck restart agent        # Restart agent only
clouddeck logs panel -f             # Stream panel logs
clouddeck logs agent -f             # Stream agent logs

# User Management
sudo clouddeck user list            # List panel users
sudo clouddeck user add <user>      # Add an operator account
sudo clouddeck user passwd          # Reset password (invalidates sessions)

# Maintenance
sudo clouddeck update [tag]         # Upgrade to latest or specific release
sudo clouddeck reinstall            # Refresh current version binaries
sudo clouddeck uninstall [--purge]  # Remove binaries/services (or all data)
```

---

## Configuration

### Panel (`/etc/clouddeck/panel.env`)

| Variable | Default | Description |
| :--- | :--- | :--- |
| `AGENT_URL` | `http://127.0.0.1:9090` | Internal Go agent endpoint |
| `AGENT_AUTH_TOKEN` | *(Generated)* | Shared token for agent requests |
| `PANEL_SESSION_SECRET` | *(Generated)* | HMAC secret for session cookies |
| `PANEL_DATA_DIR` | `/var/lib/clouddeck/panel` | User database and session storage |
| `PANEL_COOKIE_SECURE` | `false` (until SSL enabled) | Forces `Secure` cookie attribute |
| `PANEL_SEED_ADMIN` | unset | Unattended admin username |
| `PANEL_SEED_PASSWORD` | unset | Unattended admin password |

### Agent (`/etc/clouddeck/agent.env`)

| Variable | Default | Description |
| :--- | :--- | :--- |
| `AGENT_LISTEN` | `127.0.0.1:9090` | Privileged agent listener (localhost) |
| `AGENT_AUTH_TOKEN` | *(Generated)* | Required token for API operations |
| `AGENT_STATE_DIR` | `/var/lib/clouddeck/agent` | Sites, tasks, and audit logs |
| `AGENT_NGINX_SITES_DIR` | `/etc/nginx/conf.d` | Nginx virtual host configs |
| `AGENT_WEBROOT` | `/www/wwwroot` | Base directory for site webroots |
| `AGENT_PHP_FPM_SOCK` | `/run/php/php{{version}}-fpm.sock` | PHP-FPM socket path template |
| `AGENT_APP_SUPERVISOR` | `systemd` | Process supervisor (`systemd`, `pm2`, `supervisor`) |
| `AGENT_PANEL_PORT` | `2083` | Public panel port |
| `AGENT_PANEL_INTERNAL_PORT` | `2082` | Internal port when SSL proxy is active |
| `AGENT_PANEL_SSL_DIR` | `/etc/clouddeck/ssl` | Panel SSL certificate directory |
| `AGENT_BACKUP_DIR` | `/var/lib/clouddeck/backups` | Local backup archives directory |

---

## Building from Source

Requirements: **Node.js 20+** and **Go 1.23+**.

```bash
# Panel
cd panel && npm install && npm run dev

# Agent (dry-run mode outputs simulated configs to agent/data/dryrun/)
cd agent && AGENT_DRY_RUN=true go run ./cmd/clouddeck-agent

# Tests
cd agent && go test ./... && go vet ./...
cd panel && npm run typecheck && npm run build
```

---

## Recent Releases

- **v0.6.43** — Orphan daemon garbage collection in `ReconcileApps`, smart port conflict fallback, zero-dependency app starters, and dynamic WordPress preview config.
- **v0.6.42** — In-panel preview reverse proxy virtual host routing via `node:http` and automated Laravel schema migrations.
- **v0.6.41** — Live application provisioning terminal, Composer auto-provisioning, and local domain resolution guide.
- **v0.6.40** — WordPress dual-host database socket fix (`localhost` + `127.0.0.1`) and Git/CI/CD webhook deployments.
- **v0.6.39** — Ed25519 deploy keys, GitHub/GitLab webhook deployments, and updated templates (WordPress 7.1.4, Laravel 13, Next.js 16.4, Django 6.1).

See [GitHub Releases](https://github.com/dakshraman/clouddeck/releases) for the full changelog.

---

## Community & License

- **Issues & Bugs:** [GitHub Issues](https://github.com/dakshraman/clouddeck/issues)
- **Documentation:** [`docs/`](docs/)
- **License:** Open-source software. See [LICENSE](LICENSE) for details.
