# Fills in a Windows file dialog of the given process and confirms it. Sends messages directly to the dialog,
# without simulated typing, so it cannot affect other windows.
param([int]$ProcessId, [string]$Title, [string]$Path)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class FileDialogDriver {
  delegate bool Visitor(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visitor visitor, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Visitor visitor, IntPtr data);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr window, int message, IntPtr w, string l);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, int message, IntPtr w, IntPtr l);
  static string ClassOf(IntPtr w) { var s = new StringBuilder(100); GetClassName(w, s, 100); return s.ToString(); }
  static string TextOf(IntPtr w) { var s = new StringBuilder(300); GetWindowText(w, s, 300); return s.ToString(); }
  public static string Confirm(int process, string title, string path) {
    IntPtr dialog = IntPtr.Zero, edit = IntPtr.Zero;
    EnumWindows((w, d) => {
      int owner; GetWindowThreadProcessId(w, out owner);
      if (owner == process && ClassOf(w) == "#32770" && IsWindowVisible(w) && TextOf(w) == title) dialog = w;
      return true;
    }, IntPtr.Zero);
    if (dialog == IntPtr.Zero) return "no dialog";
    EnumChildWindows(dialog, (w, d) => {
      int id = GetDlgCtrlID(w);
      if (ClassOf(w) == "Edit" && IsWindowVisible(w) && (id == 1001 || id == 1148)) edit = w;
      return true;
    }, IntPtr.Zero);
    if (edit == IntPtr.Zero) return "no file name field";
    SendMessage(edit, 0x000C, IntPtr.Zero, path); // WM_SETTEXT
    PostMessage(dialog, 0x0111, (IntPtr)1, IntPtr.Zero); // WM_COMMAND, IDOK
    return "";
  }
}
'@
for ($i = 0; $i -lt 50; $i++) {
  $problem = [FileDialogDriver]::Confirm($ProcessId, $Title, $Path)
  if (-not $problem) { exit 0 }
  Start-Sleep -Milliseconds 200
}
throw "$Title`: $problem"
