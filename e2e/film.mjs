import { execFileSync } from "node:child_process";

/** Generates a short test film with a tone, so that no real recordings are needed in the repository. */
export function makeFilm(path, seconds, tone, codecs = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart"]) {
  execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-y", "-f", "lavfi", "-i", `testsrc2=s=640x360:r=25:d=${seconds}`,
    "-f", "lavfi", "-i", `sine=f=${tone}:d=${seconds}`, ...codecs, "-shortest", path]);
}
