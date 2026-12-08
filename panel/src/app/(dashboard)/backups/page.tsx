import { BackupsView } from "@/components/backups/backups-view";
import { BackupScheduleCard } from "@/components/backup-schedule";
import { CloudDestinationsCard } from "@/components/backups/cloud-destinations-card";

export default function BackupsPage() {
  return (
    <div className="space-y-6">
      <BackupsView />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2 items-stretch">
        <CloudDestinationsCard />
        <BackupScheduleCard />
      </div>
    </div>
  );
}
