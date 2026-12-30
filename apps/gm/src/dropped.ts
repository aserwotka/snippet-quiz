/** The part of WebView2's interface used here. */
interface WebView {
  postMessageWithAdditionalObjects(message: string, objects: object[]): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  removeEventListener(type: "message", listener: (event: MessageEvent) => void): void;
}

/** Asks the Windows application where a dropped file is stored: FFmpeg reads the original instead of a copy. */
export function pathOf(file: File): Promise<string> {
  const webview = (window as { chrome?: { webview?: WebView } }).chrome?.webview;
  return new Promise((resolve, reject) => {
    if (!webview) return reject(new Error("Not in the Windows application"));
    const request = crypto.randomUUID();
    const finish = () => { clearTimeout(timer); webview.removeEventListener("message", answer); };
    const answer = ({ data }: MessageEvent) => {
      if (data?.request !== request) return;
      finish();
      if (data.path) resolve(data.path); else reject(new Error("The file is not on the disk"));
    };
    const timer = setTimeout(() => { finish(); reject(new Error("No answer from the application")); }, 5000);
    webview.addEventListener("message", answer);
    webview.postMessageWithAdditionalObjects(request, [file]);
  });
}
