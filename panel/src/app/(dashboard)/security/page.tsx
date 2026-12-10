import { AuditLogCard } from "@/components/security/audit-log-card";
import { SecurityView } from "@/components/security/security-view";

export default function SecurityPage() {
  return (
    <div className="grid gap-6">
      <SecurityView />
      <AuditLogCard />
    </div>
  );
}
