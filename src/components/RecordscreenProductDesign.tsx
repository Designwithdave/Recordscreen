import { CheckmarkBadge01Icon, Camera01Icon, ArrowDown01Icon, Radio01Icon, FilmRoll01Icon, Download01Icon, Film01Icon, DashboardSpeed01Icon, Layers01Icon, Maximize01Icon, Mic01Icon, ComputerArrowUpIcon, CursorPointer01Icon, SidebarRight01Icon, PauseIcon, PlayIcon, Scissor01Icon, Settings02Icon, SparklesIcon, Square01Icon, MagicWand01Icon, ZapIcon } from "hugeicons-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

const sources = [
  { name: "Primary display", detail: "2560 x 1440", active: true },
  { name: "Browser window", detail: "Recordscreen demo", active: false },
  { name: "Region capture", detail: "Manual frame", active: false },
];

const timelineTracks = [
  { label: "Screen", color: "from-cyan-400 to-sky-500", width: "88%", left: "4%" },
  { label: "Camera", color: "from-emerald-400 to-teal-500", width: "22%", left: "58%" },
  { label: "Zoom", color: "from-amber-300 to-orange-400", width: "38%", left: "27%" },
  { label: "Audio", color: "from-rose-400 to-pink-500", width: "68%", left: "11%" },
];

function IconButton({
  label,
  children,
  active = false,
}: {
  label: string;
  children: ReactNode;
  active?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className={`flex h-9 w-9 items-center justify-center rounded-md border transition ${
            active
              ? "border-cyan-300/60 bg-cyan-300/15 text-cyan-100"
              : "border-border/10 bg-secondary text-slate-300 hover:border-border/20 hover:bg-secondary/[0.07]"
          }`}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

export default function RecordscreenProductDesign() {
  return (
    <TooltipProvider delayDuration={150} skipDelayDuration={0}>
      <div className="min-h-screen bg-[#101114] text-slate-100">
        <div className="flex min-h-screen">
          <aside className="flex w-[76px] flex-col items-center border-r border-border/10 bg-[#17191d] py-5">
            <div className="mb-8 flex h-11 w-11 items-center justify-center rounded-lg bg-cyan-300 text-slate-950 shadow-lg shadow-cyan-500/20">
              <FilmRoll01Icon className="h-5 w-5" />
            </div>
            <nav className="flex flex-1 flex-col gap-3">
              <IconButton label="Record" active>
                <Radio01Icon className="h-4 w-4" />
              </IconButton>
              <IconButton label="Editor">
                <Film01Icon className="h-4 w-4" />
              </IconButton>
              <IconButton label="Smart zoom">
                <MagicWand01Icon className="h-4 w-4" />
              </IconButton>
              <IconButton label="Export">
                <Download01Icon className="h-4 w-4" />
              </IconButton>
            </nav>
            <IconButton label="Settings">
              <Settings02Icon className="h-4 w-4" />
            </IconButton>
          </aside>

          <main className="flex min-w-0 flex-1 flex-col">
            <header className="flex h-16 items-center justify-between border-b border-border/10 bg-[#15171b] px-6">
              <div className="flex items-center gap-4">
                <div>
                  <p className="text-sm font-semibold text-foreground">New recording</p>
                  <p className="text-xs text-slate-400">Studio capture workspace</p>
                </div>
                <Badge className="rounded-md border-emerald-400/30 bg-emerald-400/10 text-emerald-200 hover:bg-emerald-400/10">
                  <CheckmarkBadge01Icon className="mr-1.5 h-3.5 w-3.5" />
                  Native pipeline
                </Badge>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" className="h-9 border-border/10 bg-secondary text-slate-200 hover:bg-accent">
                  <Maximize01Icon className="mr-2 h-4 w-4" />
                  Floating bar
                </Button>
                <Button className="h-9 bg-rose-500 text-foreground hover:bg-rose-400">
                  <Radio01Icon className="mr-2 h-4 w-4" />
                  Start recording
                </Button>
              </div>
            </header>

            <div className="grid min-h-0 flex-1 grid-cols-[300px_minmax(0,1fr)_320px]">
              <section className="border-r border-border/10 bg-[#191b20] p-5">
                <div className="mb-5 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">Capture source</h2>
                    <p className="text-xs text-slate-400">Screen, camera, and audio</p>
                  </div>
                  <Button size="icon" variant="outline" className="h-8 w-8 border-border/10 bg-secondary">
                    <ArrowDown01Icon className="h-4 w-4" />
                  </Button>
                </div>

                <div className="space-y-2">
                  {sources.map((source) => (
                    <button
                      key={source.name}
                      type="button"
                      className={`flex w-full items-center gap-3 rounded-md border p-3 text-left transition ${
                        source.active
                          ? "border-cyan-300/50 bg-cyan-300/10"
                          : "border-border/10 bg-white/[0.035] hover:border-border/20"
                      }`}
                    >
                      <ComputerArrowUpIcon className={source.active ? "h-4 w-4 text-cyan-200" : "h-4 w-4 text-slate-400"} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-slate-100">{source.name}</span>
                        <span className="block truncate text-xs text-slate-400">{source.detail}</span>
                      </span>
                    </button>
                  ))}
                </div>

                <Separator className="my-5 bg-white/10" />

                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className="rounded-md border border-border/10 bg-secondary p-3 text-left">
                    <Camera01Icon className="mb-3 h-4 w-4 text-emerald-300" />
                    <p className="text-xs font-medium text-foreground">Camera</p>
                    <p className="text-xs text-slate-400">Corner overlay</p>
                  </button>
                  <button type="button" className="rounded-md border border-border/10 bg-secondary p-3 text-left">
                    <Mic01Icon className="mb-3 h-4 w-4 text-amber-300" />
                    <p className="text-xs font-medium text-foreground">Mic</p>
                    <p className="text-xs text-slate-400">Studio USB</p>
                  </button>
                </div>

                <div className="mt-5 rounded-md border border-border/10 bg-[#111317] p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-300">Input level</span>
                    <span className="text-xs text-emerald-300">-12 dB</span>
                  </div>
                  <Progress value={64} className="h-2 bg-white/10" />
                </div>
              </section>

              <section className="flex min-w-0 flex-col bg-[#101114]">
                <div className="flex items-center justify-between border-b border-border/10 px-6 py-4">
                  <Tabs defaultValue="preview">
                    <TabsList className="h-9 rounded-md bg-accent p-1">
                      <TabsTrigger value="preview" className="h-7 rounded-sm px-3 text-xs">
                        Preview
                      </TabsTrigger>
                      <TabsTrigger value="edit" className="h-7 rounded-sm px-3 text-xs">
                        Edit
                      </TabsTrigger>
                      <TabsTrigger value="export" className="h-7 rounded-sm px-3 text-xs">
                        Export
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <Radio01Icon className="h-3.5 w-3.5 text-rose-300" />
                    00:02:18
                  </div>
                </div>

                <div className="flex flex-1 items-center justify-center p-8">
                  <div className="w-full max-w-5xl">
                    <div className="overflow-hidden rounded-lg border border-border/10 bg-[#08090c] shadow-2xl shadow-black/40">
                      <div className="flex h-9 items-center gap-2 border-b border-border/10 bg-[#181a20] px-3">
                        <span className="h-2.5 w-2.5 rounded-full bg-rose-400" />
                        <span className="h-2.5 w-2.5 rounded-full bg-amber-300" />
                        <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                        <span className="ml-3 text-xs text-slate-400">recordscreen.app/demo</span>
                      </div>
                      <div className="relative aspect-video overflow-hidden bg-[#f7fafc]">
                        <div className="absolute inset-x-0 top-0 flex h-14 items-center justify-between border-b border-slate-200 bg-white px-6">
                          <div className="flex items-center gap-3">
                            <div className="h-7 w-7 rounded-md bg-slate-950" />
                            <div className="h-3 w-24 rounded bg-slate-200" />
                          </div>
                          <div className="flex gap-2">
                            <div className="h-7 w-20 rounded bg-cyan-100" />
                            <div className="h-7 w-20 rounded bg-slate-900" />
                          </div>
                        </div>
                        <div className="absolute left-10 top-24 h-48 w-[42%] rounded-lg border border-slate-200 bg-white shadow-xl">
                          <div className="h-10 border-b border-slate-100 px-4 py-3">
                            <div className="h-3 w-32 rounded bg-slate-200" />
                          </div>
                          <div className="space-y-3 p-4">
                            <div className="h-4 w-3/4 rounded bg-slate-200" />
                            <div className="h-4 w-2/3 rounded bg-slate-100" />
                            <div className="h-16 rounded-md bg-cyan-50" />
                          </div>
                        </div>
                        <div className="absolute bottom-16 right-16 h-36 w-36 overflow-hidden rounded-full border-4 border-border bg-emerald-200 shadow-xl">
                          <div className="mt-8 h-16 w-full rounded-t-full bg-emerald-500/50" />
                          <div className="mx-auto -mt-20 h-14 w-14 rounded-full bg-amber-100" />
                        </div>
                        <div className="absolute left-[48%] top-[44%] rounded-md bg-slate-950 px-3 py-2 text-xs font-medium text-foreground shadow-lg">
                          Smart Zoom: 142%
                        </div>
                        <CursorPointer01Icon className="absolute left-[54%] top-[51%] h-7 w-7 fill-white text-slate-950 drop-shadow" />
                      </div>
                    </div>

                    <div className="mt-5 flex items-center justify-center gap-3">
                      <Button size="icon" variant="outline" className="h-10 w-10 border-border/10 bg-secondary">
                        <Scissor01Icon className="h-4 w-4" />
                      </Button>
                      <Button size="icon" className="h-12 w-12 rounded-full bg-white text-slate-950 hover:bg-slate-200">
                        <PauseIcon className="h-5 w-5" />
                      </Button>
                      <Button size="icon" variant="outline" className="h-10 w-10 border-border/10 bg-secondary">
                        <Square01Icon className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="border-t border-border/10 bg-[#17191d] p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <PlayIcon className="h-3.5 w-3.5" />
                      00:00
                      <span className="text-slate-600">/</span>
                      04:36
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge className="rounded-md bg-amber-300/10 text-amber-200 hover:bg-amber-300/10">
                        <SparklesIcon className="mr-1.5 h-3.5 w-3.5" />
                        6 zoom moments
                      </Badge>
                      <Badge className="rounded-md bg-cyan-300/10 text-cyan-200 hover:bg-cyan-300/10">
                        60 fps
                      </Badge>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {timelineTracks.map((track) => (
                      <div key={track.label} className="grid grid-cols-[72px_1fr] items-center gap-3">
                        <span className="text-xs text-slate-400">{track.label}</span>
                        <div className="relative h-8 rounded-md border border-border/8 bg-white/[0.035]">
                          <div
                            className={`absolute top-1.5 h-5 rounded bg-gradient-to-r ${track.color}`}
                            style={{ left: track.left, width: track.width }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              <aside className="border-l border-border/10 bg-[#191b20] p-5">
                <div className="mb-5 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">Smart edit</h2>
                    <p className="text-xs text-slate-400">Automatic polish</p>
                  </div>
                  <SidebarRight01Icon className="h-4 w-4 text-slate-500" />
                </div>

                <div className="space-y-3">
                  <div className="rounded-md border border-cyan-300/20 bg-cyan-300/10 p-4">
                    <div className="mb-3 flex items-center gap-2">
                      <ZapIcon className="h-4 w-4 text-cyan-200" />
                      <p className="text-sm font-medium text-cyan-100">Cursor-driven zoom</p>
                    </div>
                    <p className="text-xs leading-5 text-cyan-100/70">
                      Native cursor telemetry is mapped into smooth zoom keyframes.
                    </p>
                  </div>

                  <div className="rounded-md border border-border/10 bg-white/[0.035] p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-300">Background blur</span>
                      <span className="rounded-full bg-emerald-300/15 px-2 py-0.5 text-xs text-emerald-200">On</span>
                    </div>
                    <Progress value={82} className="h-2 bg-white/10" />
                  </div>

                  <div className="rounded-md border border-border/10 bg-white/[0.035] p-4">
                    <div className="mb-4 flex items-center gap-2">
                      <Layers01Icon className="h-4 w-4 text-amber-200" />
                      <span className="text-sm font-medium text-foreground">Scene layout</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {["Corner", "Side", "PiP"].map((layout, index) => (
                        <button
                          key={layout}
                          type="button"
                          className={`h-16 rounded-md border text-xs ${
                            index === 0
                              ? "border-amber-300/50 bg-amber-300/10 text-amber-100"
                              : "border-border/10 bg-secondary text-slate-400"
                          }`}
                        >
                          {layout}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <Separator className="my-5 bg-white/10" />

                <div className="space-y-3">
                  <div className="flex items-center justify-between rounded-md border border-border/10 bg-white/[0.035] p-3">
                    <div className="flex items-center gap-3">
                      <DashboardSpeed01Icon className="h-4 w-4 text-emerald-300" />
                      <div>
                        <p className="text-xs font-medium text-foreground">Export quality</p>
                        <p className="text-xs text-slate-400">4K, balanced</p>
                      </div>
                    </div>
                    <ArrowDown01Icon className="h-4 w-4 text-slate-500" />
                  </div>
                  <Button className="w-full bg-cyan-300 text-slate-950 hover:bg-cyan-200">
                    <Download01Icon className="mr-2 h-4 w-4" />
                    Export MP4
                  </Button>
                </div>
              </aside>
            </div>
          </main>
        </div>
      </div>
    </TooltipProvider>
  );
}
