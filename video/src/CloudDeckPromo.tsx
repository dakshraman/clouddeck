import React from "react";
import {
  AbsoluteFill,
  interpolate,
  Series,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  Bot,
  CheckCircle2,
  Clock,
  Cloud,
  Database,
  FolderCode,
  GitBranch,
  Globe,
  HardDrive,
  Laptop,
  Layers,
  Mail,
  Server,
  ShieldCheck,
  Stethoscope,
  Terminal,
} from "lucide-react";

const COLORS = {
  bg: "#FAF9F6",
  bgSubtle: "#F3F1EC",
  card: "#FFFFFF",
  ink: "#141413",
  muted: "#57534E",
  accent: "#0F766E",
  success: "#059669",
  amber: "#D97706",
  border: "rgba(20, 20, 19, 0.1)",
};

const FONT_FAMILY =
  '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif';

const FAST_SPRING = { damping: 28, stiffness: 300, mass: 0.85 };

const CloudDeckLogo: React.FC<{ size?: number }> = ({ size = 128 }) => (
  <div
    style={{
      width: size,
      height: size,
      borderRadius: size * 0.24,
      background: "#141413",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      boxShadow: "0 20px 48px rgba(20, 20, 19, 0.16)",
    }}
  >
    <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 32 32" fill="none">
      <path d="M16 5L27 11L16 17L5 11L16 5Z" fill="#0F766E" />
      <path d="M16 12L27 18L16 24L5 18L16 12Z" fill="#5EEAD4" fillOpacity="0.88" />
      <path d="M16 19L27 25L16 31L5 25L16 19Z" fill="#F59E0B" fillOpacity="0.92" />
    </svg>
  </div>
);

const SceneWrapper: React.FC<{
  children: React.ReactNode;
  duration: number;
  bg?: string;
}> = ({ children, duration, bg = COLORS.bg }) => {
  const frame = useCurrentFrame();
  const fadeOut = interpolate(frame, [duration - 10, duration], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return (
    <AbsoluteFill
      style={{
        backgroundColor: bg,
        fontFamily: FONT_FAMILY,
        justifyContent: "center",
        padding: "0 64px",
        opacity: fadeOut,
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

const FeatureRow: React.FC<{
  icon: React.ElementType;
  title: string;
  desc: string;
  delay: number;
  cardBg?: string;
}> = ({ icon: Icon, title, desc, delay, cardBg = COLORS.card }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: frame - delay, fps, config: FAST_SPRING });

  return (
    <div
      style={{
        background: cardBg,
        border: `1px solid ${COLORS.border}`,
        borderRadius: 28,
        padding: "32px 36px",
        display: "flex",
        alignItems: "center",
        gap: 26,
        opacity: s,
        transform: `translateY(${interpolate(s, [0, 1], [24, 0])}px)`,
        boxShadow: "0 4px 18px rgba(20, 20, 19, 0.03)",
      }}
    >
      <div
        style={{
          width: 78,
          height: 78,
          borderRadius: 20,
          background: "rgba(15, 118, 110, 0.12)",
          color: COLORS.accent,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <Icon size={40} />
      </div>
      <div>
        <div style={{ fontSize: 36, fontWeight: 700, color: COLORS.ink }}>{title}</div>
        <div style={{ fontSize: 27, color: COLORS.muted, marginTop: 6, lineHeight: 1.35 }}>{desc}</div>
      </div>
    </div>
  );
};

// 1. Hook (110f = 3.7s)
const Scene1Hook: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const logoS = spring({ frame, fps, config: FAST_SPRING });
  const textS = spring({ frame: frame - 8, fps, config: FAST_SPRING });

  return (
    <SceneWrapper duration={110}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center" }}>
        <div
          style={{
            transform: `scale(${interpolate(logoS, [0, 1], [0.78, 1])})`,
            opacity: logoS,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 22,
          }}
        >
          <CloudDeckLogo size={144} />
          <span style={{ fontSize: 66, fontWeight: 700, letterSpacing: "-0.03em", color: COLORS.ink }}>
            CloudDeck
          </span>
        </div>

        <h1
          style={{
            marginTop: 52,
            fontSize: 84,
            fontWeight: 700,
            lineHeight: 1.06,
            letterSpacing: "-0.04em",
            color: COLORS.ink,
            opacity: textS,
            transform: `translateY(${interpolate(textS, [0, 1], [28, 0])}px)`,
          }}
        >
          Ditch expensive <span style={{ color: COLORS.accent }}>cPanel.</span>
        </h1>

        <p style={{ marginTop: 28, fontSize: 38, lineHeight: 1.35, fontWeight: 500, color: COLORS.muted, opacity: textS }}>
          The free, open-source hosting deck for Linux, macOS &amp; Windows.
        </p>
      </div>
    </SceneWrapper>
  );
};

// 2. RAM & Cost (140f = 4.7s)
const Scene2RamCost: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: FAST_SPRING });
  const numS = spring({ frame: frame - 10, fps, config: { damping: 24, stiffness: 200 } });
  const ram = (Math.round(interpolate(numS, [0, 1], [0, 46.8]) * 10) / 10).toFixed(1);

  return (
    <SceneWrapper duration={140}>
      <div style={{ opacity: enter, transform: `translateY(${interpolate(enter, [0, 1], [28, 0])}px)`, display: "flex", flexDirection: "column", gap: 28 }}>
        <div style={{ fontSize: 32, fontWeight: 700, color: COLORS.accent }}>30x LIGHTER &amp; $0/MO</div>
        <h2 style={{ fontSize: 60, fontWeight: 700, letterSpacing: "-0.03em", color: COLORS.ink, lineHeight: 1.1 }}>
          Keep your server RAM &amp; your money.
        </h2>

        <div style={{ background: COLORS.card, border: `2px solid ${COLORS.accent}`, borderRadius: 36, padding: 48, boxShadow: "0 16px 40px rgba(15, 118, 110, 0.1)" }}>
          <div style={{ fontSize: 32, color: COLORS.muted, fontWeight: 600 }}>CloudDeck Idle RAM</div>
          <div style={{ fontSize: 116, fontWeight: 700, color: COLORS.accent, lineHeight: 1.05, marginTop: 10, fontVariantNumeric: "tabular-nums" }}>
            {ram} MB
          </div>
          <div style={{ marginTop: 16, fontSize: 32, color: COLORS.success, fontWeight: 600 }}>
            Runs on a $4/mo 1GB VPS • MIT Licensed
          </div>
        </div>

        <div style={{ background: COLORS.bgSubtle, border: `1px solid ${COLORS.border}`, borderRadius: 32, padding: 40 }}>
          <div style={{ fontSize: 30, color: COLORS.muted, fontWeight: 600 }}>Legacy Panels (cPanel)</div>
          <div style={{ fontSize: 76, fontWeight: 700, color: COLORS.muted, marginTop: 6 }}>1,500+ MB RAM</div>
          <div style={{ marginTop: 10, fontSize: 28, color: COLORS.muted }}>$30–$60/mo per server</div>
        </div>
      </div>
    </SceneWrapper>
  );
};

// 3. Websites & Multi-Runtimes (150f = 5.0s)
const Scene3Websites: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: FAST_SPRING });

  return (
    <SceneWrapper duration={150} bg={COLORS.bgSubtle}>
      <div style={{ opacity: enter }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 12, color: COLORS.accent, fontSize: 32, fontWeight: 700 }}>
          <Globe size={36} />
          <span>WEBSITES &amp; RUNTIMES</span>
        </div>
        <h2 style={{ fontSize: 62, fontWeight: 700, letterSpacing: "-0.03em", color: COLORS.ink, marginTop: 14, marginBottom: 36, lineHeight: 1.1 }}>
          Host any modern stack.
        </h2>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <FeatureRow icon={Globe} title="WordPress & Multi-PHP" desc="PHP 8.1, 8.2, 8.3 & 8.4 side by side + staging" delay={6} />
          <FeatureRow icon={Layers} title="Node, Python, Go, Ruby & Java" desc="Systemd supervision + Nginx reverse proxy" delay={14} />
          <FeatureRow icon={Server} title="Rust Web Services" desc="Axum, Actix & Rocket compiled binaries" delay={22} />
          <FeatureRow icon={ShieldCheck} title="Automatic Free SSL" desc="Let's Encrypt + Wildcard DNS-01 renewals" delay={30} />
        </div>
      </div>
    </SceneWrapper>
  );
};

// 4. Databases & Viewers (150f = 5.0s)
const Scene4Databases: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: FAST_SPRING });
  const c1 = spring({ frame: frame - 10, fps, config: FAST_SPRING });
  const c2 = spring({ frame: frame - 20, fps, config: FAST_SPRING });

  return (
    <SceneWrapper duration={150}>
      <div style={{ opacity: enter }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 12, color: COLORS.accent, fontSize: 32, fontWeight: 700 }}>
          <Database size={36} />
          <span>DATABASES &amp; VIEWERS</span>
        </div>
        <h2 style={{ fontSize: 62, fontWeight: 700, letterSpacing: "-0.03em", color: COLORS.ink, marginTop: 14, marginBottom: 40, lineHeight: 1.1 }}>
          MySQL &amp; PostgreSQL built in.
        </h2>

        <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
          <div style={{ background: COLORS.card, border: `1px solid ${COLORS.border}`, borderRadius: 32, padding: 44, opacity: c1, transform: `translateY(${interpolate(c1, [0, 1], [24, 0])}px)`, boxShadow: "0 8px 30px rgba(20,20,19,0.04)" }}>
            <div style={{ fontSize: 42, fontWeight: 700, color: COLORS.ink }}>MariaDB / MySQL</div>
            <div style={{ fontSize: 30, color: COLORS.muted, marginTop: 10, lineHeight: 1.4 }}>
              1-click database &amp; user creation, remote MySQL hosts, SQL dumps, and <strong style={{ color: COLORS.accent }}>phpMyAdmin SSO</strong>.
            </div>
          </div>

          <div style={{ background: COLORS.card, border: `1px solid ${COLORS.border}`, borderRadius: 32, padding: 44, opacity: c2, transform: `translateY(${interpolate(c2, [0, 1], [24, 0])}px)`, boxShadow: "0 8px 30px rgba(20,20,19,0.04)" }}>
            <div style={{ fontSize: 42, fontWeight: 700, color: COLORS.ink }}>PostgreSQL Engine</div>
            <div style={{ fontSize: 30, color: COLORS.muted, marginTop: 10, lineHeight: 1.4 }}>
              Manage Postgres databases, superuser roles, connection URIs, and browse tables in <strong style={{ color: COLORS.accent }}>Adminer</strong>.
            </div>
          </div>
        </div>
      </div>
    </SceneWrapper>
  );
};

// 5. Domains & Business Email (150f = 5.0s)
const Scene5DomainsMail: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: FAST_SPRING });

  return (
    <SceneWrapper duration={150} bg={COLORS.bgSubtle}>
      <div style={{ opacity: enter }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 12, color: COLORS.accent, fontSize: 32, fontWeight: 700 }}>
          <Mail size={36} />
          <span>DOMAINS &amp; EMAIL</span>
        </div>
        <h2 style={{ fontSize: 62, fontWeight: 700, letterSpacing: "-0.03em", color: COLORS.ink, marginTop: 14, marginBottom: 36, lineHeight: 1.1 }}>
          DNS &amp; business mail included.
        </h2>

        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <FeatureRow icon={Globe} title="Domains & PowerDNS" desc="Authoritative nameserver with visual A, CNAME, MX, TXT & CAA records" delay={8} />
          <FeatureRow icon={Mail} title="Mailboxes, Forwarders & Autoresponders" desc="Postfix + Dovecot with automatic RSA-2048 DKIM & SPF" delay={18} />
          <FeatureRow icon={ShieldCheck} title="Roundcube Webmail & Rspamd" desc="1-click webmail SSO + heuristic anti-spam filtering" delay={28} />
        </div>
      </div>
    </SceneWrapper>
  );
};

// 6. 1-Click App Store & Docker (150f = 5.0s)
const Scene6AppStore: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: FAST_SPRING });

  const apps = [
    { name: "Ghost", tag: "Publishing" },
    { name: "n8n", tag: "Automation" },
    { name: "Redis", tag: "Caching" },
    { name: "Plausible", tag: "Analytics" },
    { name: "MinIO", tag: "S3 Storage" },
    { name: "PocketBase", tag: "Backend" },
  ];

  return (
    <SceneWrapper duration={150}>
      <div style={{ opacity: enter }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 12, color: COLORS.accent, fontSize: 32, fontWeight: 700 }}>
          <Layers size={36} />
          <span>1-CLICK APP STORE</span>
        </div>
        <h2 style={{ fontSize: 62, fontWeight: 700, letterSpacing: "-0.03em", color: COLORS.ink, marginTop: 14, marginBottom: 36, lineHeight: 1.1 }}>
          Deploy apps &amp; Docker stacks.
        </h2>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 22 }}>
          {apps.map((app, i) => {
            const s = spring({ frame: frame - (6 + i * 5), fps, config: FAST_SPRING });
            return (
              <div
                key={app.name}
                style={{
                  background: COLORS.card,
                  border: `1px solid ${COLORS.border}`,
                  borderRadius: 26,
                  padding: "32px 28px",
                  opacity: s,
                  transform: `scale(${interpolate(s, [0, 1], [0.94, 1])})`,
                  boxShadow: "0 6px 20px rgba(20,20,19,0.03)",
                }}
              >
                <div style={{ fontSize: 36, fontWeight: 700, color: COLORS.ink }}>{app.name}</div>
                <div style={{ fontSize: 24, fontWeight: 600, color: COLORS.accent, marginTop: 6 }}>{app.tag}</div>
              </div>
            );
          })}
        </div>

        <div style={{ marginTop: 28, background: COLORS.bgSubtle, borderRadius: 24, padding: "26px 32px", fontSize: 28, color: COLORS.muted, fontWeight: 500 }}>
          Or paste any custom <strong style={{ color: COLORS.ink }}>docker-compose.yml</strong> with auto Nginx proxying.
        </div>
      </div>
    </SceneWrapper>
  );
};

// 7. Git CI/CD & Rollbacks (150f = 5.0s)
const Scene7GitDeploy: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: FAST_SPRING });

  return (
    <SceneWrapper duration={150} bg={COLORS.bgSubtle}>
      <div style={{ opacity: enter }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 12, color: COLORS.accent, fontSize: 32, fontWeight: 700 }}>
          <GitBranch size={36} />
          <span>GIT CI/CD &amp; ROLLBACKS</span>
        </div>
        <h2 style={{ fontSize: 62, fontWeight: 700, letterSpacing: "-0.03em", color: COLORS.ink, marginTop: 14, marginBottom: 36, lineHeight: 1.1 }}>
          Zero-downtime releases.
        </h2>

        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <FeatureRow icon={GitBranch} title="GitHub & GitLab Webhooks" desc="Push to main and your site builds & deploys automatically" delay={8} />
          <FeatureRow icon={CheckCircle2} title="Atomic Symlink Swaps" desc="Visitors never see downtime during upgrades" delay={18} />
          <FeatureRow icon={Clock} title="1-Click Instant Rollback" desc="Revert to any previous release in under 1 second" delay={28} />
        </div>
      </div>
    </SceneWrapper>
  );
};

// 8. File Manager, Cron, FTP & Terminal (150f = 5.0s)
const Scene8Tools: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: FAST_SPRING });

  return (
    <SceneWrapper duration={150}>
      <div style={{ opacity: enter }}>
        <div style={{ fontSize: 32, fontWeight: 700, color: COLORS.accent }}>BUILT-IN POWER TOOLS</div>
        <h2 style={{ fontSize: 62, fontWeight: 700, letterSpacing: "-0.03em", color: COLORS.ink, marginTop: 12, marginBottom: 36, lineHeight: 1.1 }}>
          Manage files, tasks &amp; access.
        </h2>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <FeatureRow icon={FolderCode} title="File Explorer & Code Editor" desc="Edit files, chmod & extract .zip/.tar.gz in browser" delay={6} cardBg={COLORS.bgSubtle} />
          <FeatureRow icon={Clock} title="Visual Cron Scheduler" desc="Human presets + 1-click Run-Now testing" delay={14} cardBg={COLORS.bgSubtle} />
          <FeatureRow icon={HardDrive} title="Pure-FTPd & SSH Keys" desc="Jailed FTP accounts & SSH key management" delay={22} cardBg={COLORS.bgSubtle} />
          <FeatureRow icon={Terminal} title="In-Browser Web Terminal" desc="Live PTY session with full audit trail" delay={30} cardBg={COLORS.bgSubtle} />
        </div>
      </div>
    </SceneWrapper>
  );
};

// 9. Backups & Multi-Server Fleet (160f = 5.3s)
const Scene9BackupsFleet: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: FAST_SPRING });

  return (
    <SceneWrapper duration={160} bg={COLORS.bgSubtle}>
      <div style={{ opacity: enter }}>
        <div style={{ fontSize: 32, fontWeight: 700, color: COLORS.accent }}>SCALE &amp; RELIABILITY</div>
        <h2 style={{ fontSize: 62, fontWeight: 700, letterSpacing: "-0.03em", color: COLORS.ink, marginTop: 12, marginBottom: 36, lineHeight: 1.1 }}>
          Cloud backups &amp; multi-server fleet.
        </h2>

        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <FeatureRow icon={Cloud} title="Scheduled & S3 Backups" desc="Automatic site & DB backups to AWS S3, Cloudflare R2, or local disk with 1-click restore" delay={8} />
          <FeatureRow icon={Server} title="Multi-Server Fleet Control" desc="Manage Hetzner, DigitalOcean, AWS & bare-metal nodes from one unified panel" delay={18} />
          <FeatureRow icon={HardDrive} title="cPanel Migration Importer" desc="Import existing cPanel accounts directly into CloudDeck" delay={28} />
        </div>
      </div>
    </SceneWrapper>
  );
};

// 10. Zero-Root Security, Site Doctor, AI & Local Dev (180f = 6.0s)
const Scene10SecurityAI: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: FAST_SPRING });
  const scoreS = spring({ frame: frame - 14, fps, config: { damping: 24, stiffness: 200 } });
  const score = Math.round(interpolate(scoreS, [0, 1], [85, 95]));

  return (
    <SceneWrapper duration={180}>
      <div style={{ background: COLORS.card, border: `1px solid ${COLORS.border}`, borderRadius: 40, padding: 50, textAlign: "center", boxShadow: "0 20px 50px rgba(20, 20, 19, 0.06)", opacity: enter }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 12, color: COLORS.accent, fontSize: 30, fontWeight: 700 }}>
          <ShieldCheck size={36} />
          <span>ZERO-ROOT &amp; SELF-HEALING</span>
        </div>

        <div style={{ fontSize: 156, fontWeight: 700, color: COLORS.success, lineHeight: 1, marginTop: 18, fontVariantNumeric: "tabular-nums" }}>
          {score}
        </div>

        <div style={{ display: "inline-flex", alignItems: "center", gap: 12, marginTop: 14, padding: "12px 28px", borderRadius: 999, background: "rgba(5, 150, 105, 0.12)", color: COLORS.success, fontSize: 30, fontWeight: 700 }}>
          <Stethoscope size={30} />
          <span>Grade A+ • 1-Click Auto-Fix</span>
        </div>

        <div style={{ marginTop: 36, display: "flex", flexDirection: "column", gap: 16, textAlign: "left" }}>
          {[
            { icon: CheckCircle2, text: "Unprivileged UI + UFW, Fail2ban & 2FA" },
            { icon: Stethoscope, text: "Site Doctor 1-click error remediation" },
            { icon: Bot, text: "AI Agents: Claude, Codex & local Ollama" },
            { icon: Laptop, text: "macOS & Windows WSL 2 Local Dev Suite" },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.text} style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 29, fontWeight: 600, color: COLORS.ink }}>
                <Icon size={32} color={COLORS.success} style={{ flexShrink: 0 }} />
                <span>{item.text}</span>
              </div>
            );
          })}
        </div>
      </div>
    </SceneWrapper>
  );
};

// 11. CTA (160f = 5.3s)
const Scene11Cta: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: FAST_SPRING });

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.bg, fontFamily: FONT_FAMILY, justifyContent: "center", alignItems: "center", padding: "0 64px" }}>
      <div style={{ textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", opacity: enter, transform: `scale(${interpolate(enter, [0, 1], [0.9, 1])})` }}>
        <CloudDeckLogo size={144} />

        <h2 style={{ fontSize: 82, fontWeight: 700, lineHeight: 1.08, letterSpacing: "-0.035em", color: COLORS.ink, marginTop: 40 }}>
          Start free in
          <br />
          <span style={{ color: COLORS.accent }}>2 minutes.</span>
        </h2>

        <div style={{ marginTop: 40, padding: "24px 48px", borderRadius: 24, background: COLORS.accent, color: "#FFFFFF", fontSize: 40, fontWeight: 700, boxShadow: "0 16px 36px rgba(15, 118, 110, 0.28)" }}>
          clouddeck.dakshraman.in
        </div>

        <div style={{ marginTop: 36, display: "flex", alignItems: "center", gap: 18, fontSize: 28, fontWeight: 600, color: COLORS.muted }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Server size={26} /> Linux</span>
          <span>•</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Laptop size={26} /> macOS &amp; Windows</span>
        </div>

        <div style={{ marginTop: 28, fontSize: 28, fontWeight: 600, color: COLORS.ink }}>
          100% Free &amp; Open Source • By Raman Daksh
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const CloudDeckPromo: React.FC = () => {
  return (
    <Series>
      <Series.Sequence durationInFrames={110}>
        <Scene1Hook />
      </Series.Sequence>
      <Series.Sequence durationInFrames={140}>
        <Scene2RamCost />
      </Series.Sequence>
      <Series.Sequence durationInFrames={150}>
        <Scene3Websites />
      </Series.Sequence>
      <Series.Sequence durationInFrames={150}>
        <Scene4Databases />
      </Series.Sequence>
      <Series.Sequence durationInFrames={150}>
        <Scene5DomainsMail />
      </Series.Sequence>
      <Series.Sequence durationInFrames={150}>
        <Scene6AppStore />
      </Series.Sequence>
      <Series.Sequence durationInFrames={150}>
        <Scene7GitDeploy />
      </Series.Sequence>
      <Series.Sequence durationInFrames={150}>
        <Scene8Tools />
      </Series.Sequence>
      <Series.Sequence durationInFrames={160}>
        <Scene9BackupsFleet />
      </Series.Sequence>
      <Series.Sequence durationInFrames={180}>
        <Scene10SecurityAI />
      </Series.Sequence>
      <Series.Sequence durationInFrames={160}>
        <Scene11Cta />
      </Series.Sequence>
    </Series>
  );
};
