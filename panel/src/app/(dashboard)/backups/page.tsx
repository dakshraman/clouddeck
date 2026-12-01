import { BackupsView } from "@/components/backups/backups-view";
import { BackupScheduleCard } from "@/components/backup-schedule";
import { CloudDestinationsCard } from "@/components/backups/cloud-destinations-card";

export default function BackupsPage() {
  return (
    <div className="space-y-6">
      <BackupsView />
      <CloudDestinationsCard />
      <BackupScheduleCard />
    </div>
  );
}
