import type { TempoPage, TempoStoryboard } from "tempo-sdk";
import RecordscreenProductDesign from "@/components/RecordscreenProductDesign";

const page: TempoPage = {
  name: "Recordscreen Product Design",
};

export default page;

export const DesktopWorkspace: TempoStoryboard = {
  name: "Desktop Workspace",
  render: () => <RecordscreenProductDesign />,
  layout: { x: 0, y: 0, width: 1440, height: 1080 },
};
