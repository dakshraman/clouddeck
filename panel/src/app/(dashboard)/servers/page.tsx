import { FleetManager } from "@/components/fleet/fleet-manager";
import { PageHeader } from "@/components/page-header";

export default function ServersPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Servers"
        description="Servers in your fleet, their health, and node roles."
      />
      <FleetManager />
    </div>
  );
}
