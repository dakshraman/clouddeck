"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  Archive,
  Clock,
  CloudUpload,
  Database,
  FolderOpen,
  Globe,
  KeyRound,
  Mail,
  Network,
  Plus,
  Settings,
  SquareTerminal,
} from "lucide-react";
import { Card } from "@/components/ui/card";

interface Tool {
  href: string;
  label: string;
  description: string;
  icon: LucideIcon;
}

interface ToolSection {
  id: string;
  title: string;
  tools: Tool[];
}

const sections: ToolSection[] = [
  {
    id: "web",
    title: "Web",
    tools: [
      { href: "/sites", label: "Sites", description: "Domains hosted on this server.", icon: Globe },
      { href: "/sites/new", label: "New site", description: "Add a webroot and nginx vhost.", icon: Plus },
      { href: "/files", label: "Files", description: "Browse and edit document roots.", icon: FolderOpen },
      { href: "/ftp", label: "FTP", description: "FTP accounts and access.", icon: CloudUpload },
    ],
  },
  {
    id: "data",
    title: "Data",
    tools: [
      { href: "/databases", label: "Databases", description: "MariaDB databases and users.", icon: Database },
      { href: "/dns", label: "DNS", description: "PowerDNS zones and records.", icon: Network },
      { href: "/backups", label: "Backups", description: "Create, download, and restore archives.", icon: Archive },
    ],
  },
  {
    id: "email",
    title: "Email",
    tools: [{ href: "/mail", label: "Mail", description: "Mail domains, accounts, and forwarders.", icon: Mail }],
  },
  {
    id: "system",
    title: "System",
    tools: [
      { href: "/monitoring", label: "Monitoring", description: "Host metrics and web-stack services.", icon: Activity },
      { href: "/cron", label: "Cron jobs", description: "Scheduled tasks per site.", icon: Clock },
      { href: "/terminal", label: "Terminal", description: "In-browser shell on the server.", icon: SquareTerminal },
      { href: "/ssh", label: "SSH", description: "Authorized SSH keys.", icon: KeyRound },
    ],
  },
  {
    id: "preferences",
    title: "Preferences",
    tools: [
      { href: "/settings", label: "Settings", description: "Account and server information.", icon: Settings },
    ],
  },
];

export function DashboardToolbox() {
  return (
    <Card>
      <div className="border-b border-border px-5 py-4">
        <h2 className="text-sm font-medium text-card-foreground">Shortcuts</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">Every part of the panel, one click away.</p>
      </div>
      <div className="grid gap-x-6 px-5 py-3 md:grid-cols-2">
        {sections.map((section) => (
          <section key={section.id} className="py-2">
            <h3 className="mb-1 text-xs font-medium text-muted-foreground">{section.title}</h3>
            <ul>
              {section.tools.map((tool) => {
                const Icon = tool.icon;
                return (
                  <li key={tool.href}>
                    <Link
                      href={tool.href}
                      className="group flex h-9 items-center gap-2.5 rounded-md px-2 -mx-2 text-[13px] transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Icon
                        size={16}
                        className="shrink-0 text-muted-foreground/70 transition-colors group-hover:text-brand"
                        aria-hidden="true"
                      />
                      <span className="shrink-0 font-medium text-card-foreground">{tool.label}</span>
                      <span className="truncate text-xs text-muted-foreground">{tool.description}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </Card>
  );
}
