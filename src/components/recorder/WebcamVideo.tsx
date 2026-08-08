import { useRef, useEffect } from "react";

/** Webcam video component — isolated so its ref never conflicts with the main video */
export default function WebcamVideo({
  stream,
  src,
  className,
}: {
  stream: MediaStream | null | undefined;
  src?: string | null;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (stream) {
      v.srcObject = stream;
      if (src) v.src = "";
      v.play().catch(() => {});
      return;
    }
    v.srcObject = null;
    if (src) {
      v.src = src;
      v.play().catch(() => {});
    } else {
      v.removeAttribute("src");
      v.load();
    }
  }, [stream, src]);
  return <video ref={ref} autoPlay playsInline muted className={className} />;
}