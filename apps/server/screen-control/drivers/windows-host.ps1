# Windows screen host: one long-lived Windows PowerShell 5.1 process in the signed-in user's session.
# Protocol (ASCII only, one JSON object per line): in {"id":1,"cmd":"size",...}, out {"id":1,"ok":true,"result":...} or
# {"id":1,"error":"..."}; unsolicited {"event":"input","kind":"key|button|motion|stop"} for the person's real input.
# Capture is GDI, input is SendInput, windows and pages come from Win32 and UI Automation. C# 5 only (what PowerShell compiles).
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing, UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

public static class N
{
    // ---------- Win32 ----------
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int x, y; }
    [StructLayout(LayoutKind.Sequential)] struct WINDOWPLACEMENT { public int length, flags, showCmd; public POINT ptMin, ptMax; public RECT rcNormal; }
    [StructLayout(LayoutKind.Sequential)] struct BITMAPINFOHEADER { public int biSize, biWidth, biHeight; public short biPlanes, biBitCount; public int biCompression, biSizeImage, biXPelsPerMeter, biYPelsPerMeter, biClrUsed, biClrImportant; }
    [StructLayout(LayoutKind.Sequential)] struct BITMAPINFO { public BITMAPINFOHEADER header; public int colors; }
    delegate bool EnumProc(IntPtr h, IntPtr p);
    delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern short VkKeyScanW(char c);
    [DllImport("user32.dll")] static extern uint MapVirtualKeyW(uint code, uint type);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformationW(IntPtr obj, int index, StringBuilder info, int length, out int needed);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr p);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc proc, IntPtr p);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder name, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowExW(IntPtr parent, IntPtr after, string className, string title);
    [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr dialog, int id);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder text, int max);
    [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h, int index);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr h, ref WINDOWPLACEMENT p);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint message, IntPtr wParam, IntPtr lParam, uint flags, uint ms, out IntPtr result);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookExW(int id, HookProc proc, IntPtr module, uint thread);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern int GetMessageW(out MSG msg, IntPtr h, uint min, uint max);
    [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandleW(string name);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder name, ref int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attribute, out RECT value, int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attribute, out int value, int size);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, ref BITMAPINFO info, uint usage, out IntPtr bits, IntPtr section, uint offset);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
    [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr dest, int x, int y, int w, int h, IntPtr src, int sx, int sy, uint rop);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam, lParam; public uint time; public POINT pt; }

    const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
    const uint KEYEVENTF_EXTENDED = 1, KEYEVENTF_KEYUP = 2, KEYEVENTF_UNICODE = 4;
    const uint MOUSE_MOVE = 1, MOUSE_LEFTDOWN = 2, MOUSE_LEFTUP = 4, MOUSE_RIGHTDOWN = 8, MOUSE_RIGHTUP = 16, MOUSE_MIDDLEDOWN = 32, MOUSE_MIDDLEUP = 64, MOUSE_WHEEL = 0x800, MOUSE_VIRTUALDESK = 0x4000, MOUSE_ABSOLUTE = 0x8000;
    // Marks our own input in the low-level hooks next to the injected flag.
    static readonly IntPtr OWN = new IntPtr(0x4E4F5941);

    static int originX, originY, widthPx, heightPx;
    static readonly object outLock = new object();
    static readonly HashSet<ushort> heldKeys = new HashSet<ushort>();
    static readonly HashSet<string> heldButtons = new HashSet<string>();

    // ---------- JSON out ----------
    public static string Str(string s)
    {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\"");
        foreach (char c in s)
        {
            if (c == '"') b.Append("\\\""); else if (c == '\\') b.Append("\\\\");
            else if (c < 32 || c > 126) b.Append("\\u").Append(((int)c).ToString("x4"));
            else b.Append(c);
        }
        return b.Append('"').ToString();
    }

    static string Bool(bool v) { return v ? "true" : "false"; }

    public static void Write(string line)
    {
        lock (outLock) { Console.Out.WriteLine(line); Console.Out.Flush(); }
    }

    public static void Reply(object id, string json) { Write("{\"id\":" + id + ",\"ok\":true,\"result\":" + json + "}"); }
    public static void Fail(object id, string message) { Write("{\"id\":" + id + ",\"error\":" + Str(message) + "}"); }

    // ---------- start ----------
    static Thread hookThread;

    public static string Init()
    {
        try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch (Exception) { try { SetProcessDPIAware(); } catch (Exception) { } }
        if (Process.GetCurrentProcess().SessionId == 0) throw new Exception("Noyau runs in the services session (0) and cannot see the screen: start it in the signed-in user's session.");
        Size();
        if (hookThread == null)
        {
            hookThread = new Thread(HookLoop);
            hookThread.IsBackground = true;
            hookThread.SetApartmentState(ApartmentState.STA);
            hookThread.Start();
        }
        return Size();
    }

    public static string Size()
    {
        originX = GetSystemMetrics(76); originY = GetSystemMetrics(77);
        widthPx = GetSystemMetrics(78); heightPx = GetSystemMetrics(79);
        if (widthPx <= 0 || heightPx <= 0) throw new Exception("This computer has no screen to control.");
        return "{\"widthPx\":" + widthPx + ",\"heightPx\":" + heightPx + "}";
    }

    // ---------- the person's own input ----------
    static HookProc keyProc, mouseProc;
    static long lastMotion;

    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint modifiers, uint vk);
    [DllImport("user32.dll", SetLastError = true)] static extern bool PostMessageW(IntPtr h, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterWindowMessageW(string name);
    // A message no program listens to (not WM_NULL, which Windows lets through to an administrator's window).
    static readonly uint PROBE = RegisterWindowMessageW("NoyauReachable");
    static int ownEscapeAt = unchecked(Environment.TickCount - 60000);

    // Refused here from now on, even when the server is too stuck to hear it. A new host starts a new turn.
    static void Stop()
    {
        if (isStopped) return;
        isStopped = true;
        ThreadPool.QueueUserWorkItem(delegate { ReleaseAll(); });
        Event("stop");
    }

    // Windows drops what a program sends to a window of an administrator without saying so.
    static void AssertReachable(IntPtr window)
    {
        if (window != IntPtr.Zero && !PostMessageW(window, PROBE, IntPtr.Zero, IntPtr.Zero) && Marshal.GetLastWin32Error() == 5)
            throw new Exception("A window of an administrator is in front or under the pointer: Noyau cannot act on it. Ask the person to do this step.");
    }

    static void HookLoop()
    {
        keyProc = KeyHook; mouseProc = MouseHook;
        IntPtr module = GetModuleHandleW(null);
        SetWindowsHookExW(13, keyProc, module, 0);
        SetWindowsHookExW(14, mouseProc, module, 0);
        // The hooks see nothing while a window of an administrator has the focus: the stop shortcut is also asked of Windows
        // itself (Ctrl+Alt+Escape, no repeat).
        RegisterHotKey(IntPtr.Zero, 1, 0x4003, 0x1B);
        MSG msg;
        // An Escape Noyau has just sent itself is not the person's.
        while (GetMessageW(out msg, IntPtr.Zero, 0, 0) > 0) if (msg.message == 0x312 && unchecked(Environment.TickCount - ownEscapeAt) > 500) Stop();
    }

    static volatile bool isStopped;
    static void AssertNotStopped()
    {
        if (isStopped) throw new Exception("The person pressed the stop shortcut: nothing more is done on this screen.");
    }

    static void Event(string kind) { Write("{\"event\":\"input\",\"kind\":\"" + kind + "\"}"); }

    static IntPtr KeyHook(int code, IntPtr wParam, IntPtr lParam)
    {
        if (code >= 0)
        {
            int flags = Marshal.ReadInt32(lParam, 8);
            long extra = Marshal.ReadIntPtr(lParam, 16).ToInt64();
            bool own = (flags & 0x10) != 0 && extra == OWN.ToInt64();
            if (own && Marshal.ReadInt32(lParam, 0) == 0x1B) ownEscapeAt = Environment.TickCount;
            if (!own)
            {
                int message = wParam.ToInt32();
                int vk = Marshal.ReadInt32(lParam, 0);
                bool isDown = message == 0x100 || message == 0x104;
                if (isDown && vk == 0x1B && (GetAsyncKeyState(0x11) & 0x8000) != 0 && (GetAsyncKeyState(0x12) & 0x8000) != 0)
                {
                    Stop();
                    return (IntPtr)1;
                }
                Event("key");
            }
        }
        return CallNextHookEx(IntPtr.Zero, code, wParam, lParam);
    }

    static IntPtr MouseHook(int code, IntPtr wParam, IntPtr lParam)
    {
        if (code >= 0)
        {
            int flags = Marshal.ReadInt32(lParam, 12);
            long extra = Marshal.ReadIntPtr(lParam, 24).ToInt64();
            bool own = (flags & 1) != 0 && extra == OWN.ToInt64();
            if (!own)
            {
                int message = wParam.ToInt32();
                if (message == 0x200)
                {
                    long now = Environment.TickCount;
                    if (now - lastMotion > 40) { lastMotion = now; Event("motion"); }
                }
                else if (message != 0x20E) Event("button");
            }
        }
        return CallNextHookEx(IntPtr.Zero, code, wParam, lParam);
    }

    // ---------- input ----------
    static void Send(List<INPUT> inputs)
    {
        if (inputs.Count == 0) return;
        INPUT[] array = inputs.ToArray();
        if (SendInput((uint)array.Length, array, Marshal.SizeOf(typeof(INPUT))) != array.Length)
            throw new Exception("Windows refused the input: a window of an administrator, or a secure screen, has the focus.");
    }

    static INPUT Mouse(uint flags, int dx, int dy, uint data)
    {
        INPUT i = new INPUT(); i.type = INPUT_MOUSE;
        i.u.mi.dx = dx; i.u.mi.dy = dy; i.u.mi.mouseData = data; i.u.mi.dwFlags = flags; i.u.mi.dwExtraInfo = OWN;
        return i;
    }

    static INPUT Key(ushort vk, ushort scan, uint flags)
    {
        INPUT i = new INPUT(); i.type = INPUT_KEYBOARD;
        i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; i.u.ki.dwExtraInfo = OWN;
        return i;
    }

    static bool IsExtended(int vk)
    {
        return (vk >= 0x21 && vk <= 0x2E && vk != 0x2C && vk != 0x29 && vk != 0x2B) || vk == 0x5B || vk == 0x5C || vk == 0x5D || vk == 0xA3 || vk == 0xA5 || vk == 0x6F;
    }

    public static string Move(int x, int y)
    {
        AssertNotStopped();
        int nx = (int)Math.Round(Math.Max(0, Math.Min(widthPx - 1, x)) * 65535.0 / Math.Max(1, widthPx - 1));
        int ny = (int)Math.Round(Math.Max(0, Math.Min(heightPx - 1, y)) * 65535.0 / Math.Max(1, heightPx - 1));
        List<INPUT> l = new List<INPUT>(); l.Add(Mouse(MOUSE_MOVE | MOUSE_ABSOLUTE | MOUSE_VIRTUALDESK, nx, ny, 0));
        Send(l);
        return "null";
    }

    static int lastPress = Environment.TickCount - 10000;

    // How long a menu of the system can take to appear after the last press: 0 when the press went to an application.
    static int openingMs;
    static void NoteOpening(int limitMs, bool isRelease)
    {
        int since = Environment.TickCount - lastPress;
        openingMs = isRelease && since >= 0 && since < openingMs ? Math.Max(limitMs, openingMs) : limitMs;
    }

    // An accessibility read in the first 30 ms after a click froze a page change of the Windows Settings (5 clicks of 7, none of 10
    // with this wait): no read before the application had time to act on a click or a key.
    static void LetPressAct()
    {
        int left = 250 - (Environment.TickCount - lastPress);
        if (left > 0 && left <= 250) Thread.Sleep(left);
    }

    public static string Button(string name, bool isDown)
    {
        AssertNotStopped();
        uint flag = name == "right" ? (isDown ? MOUSE_RIGHTDOWN : MOUSE_RIGHTUP) : name == "middle" ? (isDown ? MOUSE_MIDDLEDOWN : MOUSE_MIDDLEUP) : (isDown ? MOUSE_LEFTDOWN : MOUSE_LEFTUP);
        List<INPUT> l = new List<INPUT>(); l.Add(Mouse(flag, 0, 0, 0));
        POINT at; bool isOnShell = !GetCursorPos(out at) || IsShellWindow(GetAncestor(WindowFromPoint(at), 2));
        if (isDown) AssertReachable(GetAncestor(WindowFromPoint(at), 2));
        NoteOpening(isOnShell ? 1000 : 0, !isDown);
        Send(l);
        if (isDown) heldButtons.Add(name); else heldButtons.Remove(name);
        lastPress = Environment.TickCount;
        isKeyboardUnnamed = false;
        return "null";
    }

    public static string Wheel(int notches)
    {
        AssertNotStopped();
        List<INPUT> l = new List<INPUT>(); l.Add(Mouse(MOUSE_WHEEL, 0, 0, unchecked((uint)(notches * 120))));
        Send(l);
        return "null";
    }

    // The last list named no active window, so the rules judged none: a window that takes the front since then gets no key
    // before a new list, a click or a focus that worked.
    static bool isKeyboardUnnamed;

    static void AssertKeyboard()
    {
        if (Front() == IntPtr.Zero || isKeyboardUnnamed) throw new Exception("No window has the keyboard: list the windows and focus one first.");
        AssertReachable(Front());
    }

    // events: pairs (vk, isDown) of one chord, sent in one call so nothing interleaves with it.
    public static string Keys(int[] vks, bool[] downs)
    {
        AssertNotStopped();
        if (Array.IndexOf(downs, true) >= 0) AssertKeyboard();
        List<INPUT> l = new List<INPUT>();
        for (int n = 0; n < vks.Length; n++)
        {
            uint flags = (IsExtended(vks[n]) ? KEYEVENTF_EXTENDED : 0) | (downs[n] ? 0 : KEYEVENTF_KEYUP);
            l.Add(Key((ushort)vks[n], (ushort)MapVirtualKeyW((uint)vks[n], 0), flags));
            if (downs[n]) heldKeys.Add((ushort)vks[n]); else heldKeys.Remove((ushort)vks[n]);
        }
        bool isEscape = Array.TrueForAll(vks, delegate(int vk) { return vk == 0x1B; });
        bool isWindowsKey = Array.IndexOf(vks, 0x5B) >= 0;
        NoteOpening(isWindowsKey ? (Array.IndexOf(vks, 0x58) >= 0 ? 1500 : 1000) : !isEscape && IsShellInFront() ? 1000 : 0, Array.IndexOf(downs, true) < 0);
        Send(l);
        lastPress = Environment.TickCount;
        return "null";
    }

    // The key and shift state (1 Shift, 2 Control, 4 Alt) that types this character in the current layout, or null.
    public static string ScanChar(string text)
    {
        short r = VkKeyScanW(text[0]);
        if (r == -1) return "null";
        return "{\"vk\":" + (r & 0xff) + ",\"state\":" + ((r >> 8) & 0xff) + "}";
    }

    public static string Text(string text)
    {
        AssertNotStopped();
        AssertKeyboard();
        List<INPUT> l = new List<INPUT>();
        foreach (char c in text)
        {
            if (c == '\r') continue;
            if (c == '\n' || c == '\t')
            {
                ushort vk = c == '\n' ? (ushort)0x0D : (ushort)0x09;
                l.Add(Key(vk, (ushort)MapVirtualKeyW(vk, 0), 0)); l.Add(Key(vk, (ushort)MapVirtualKeyW(vk, 0), KEYEVENTF_KEYUP));
            }
            else
            {
                // A key of the layout behaves like real typing everywhere; a Unicode packet is for what the layout lacks.
                short scan = VkKeyScanW(c);
                if (scan != -1 && ((scan >> 8) & 6) == 0)
                {
                    ushort vk = (ushort)(scan & 0xff);
                    bool shift = ((scan >> 8) & 1) != 0;
                    if (shift) l.Add(Key(0xA0, (ushort)MapVirtualKeyW(0xA0, 0), 0));
                    l.Add(Key(vk, (ushort)MapVirtualKeyW(vk, 0), IsExtended(vk) ? KEYEVENTF_EXTENDED : 0)); l.Add(Key(vk, (ushort)MapVirtualKeyW(vk, 0), KEYEVENTF_KEYUP | (IsExtended(vk) ? KEYEVENTF_EXTENDED : 0)));
                    if (shift) l.Add(Key(0xA0, (ushort)MapVirtualKeyW(0xA0, 0), KEYEVENTF_KEYUP));
                }
                else { l.Add(Key(0, c, KEYEVENTF_UNICODE)); l.Add(Key(0, c, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)); }
            }
        }
        if (text.IndexOf('\n') >= 0) NoteOpening(IsShellInFront() ? 1000 : 0, false);
        Send(l);
        // Not for the other characters: the password check before each one would then take 250 ms.
        if (text.IndexOf('\n') >= 0) lastPress = Environment.TickCount;
        return "null";
    }

    public static string ReleaseAll()
    {
        List<INPUT> l = new List<INPUT>();
        foreach (ushort vk in heldKeys) l.Add(Key(vk, (ushort)MapVirtualKeyW(vk, 0), (IsExtended(vk) ? KEYEVENTF_EXTENDED : 0) | KEYEVENTF_KEYUP));
        foreach (string b in heldButtons) l.Add(Mouse(b == "right" ? MOUSE_RIGHTUP : b == "middle" ? MOUSE_MIDDLEUP : MOUSE_LEFTUP, 0, 0, 0));
        heldKeys.Clear(); heldButtons.Clear();
        try { Send(l); } catch (Exception) { }
        return "null";
    }

    public static string Pointer()
    {
        POINT p; GetCursorPos(out p);
        int mask = ((GetAsyncKeyState(0x11) & 0x8000) != 0 ? 4 : 0) | ((GetAsyncKeyState(0x12) & 0x8000) != 0 ? 8 : 0);
        return "{\"x\":" + (p.x - originX) + ",\"y\":" + (p.y - originY) + ",\"mask\":" + mask + "}";
    }

    [DllImport("wtsapi32.dll")] static extern bool WTSQuerySessionInformationW(IntPtr server, int session, int infoClass, out IntPtr buffer, out int bytes);
    [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr buffer);

    [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int infoClass, out int value, int length, out int needed);

    // Raised through UAC (TokenElevationType "full"). With UAC off Windows has no such step, and this stays false.
    public static bool IsElevatedByUac()
    {
        int type, needed;
        return GetTokenInformation(System.Security.Principal.WindowsIdentity.GetCurrent().Token, 18, out type, 4, out needed) && type == 2;
    }

    // WTSSessionInfoEx: the session's lock flag sits at byte 16, 0 when locked (Windows 8 and later).
    static bool IsSessionLocked()
    {
        IntPtr info; int bytes;
        if (!WTSQuerySessionInformationW(IntPtr.Zero, -1, 25, out info, out bytes)) return false;
        try { return bytes >= 20 && Marshal.ReadInt32(info, 16) == 0; }
        finally { WTSFreeMemory(info); }
    }

    // The UAC prompt and the password screen run on a desktop this process cannot open. The first lock screen of
    // Windows 11 stays on the ordinary desktop: only the session says it is locked.
    public static string IsLocked()
    {
        if (IsSessionLocked()) return "true";
        IntPtr desktop = OpenInputDesktop(0, false, 0x1);
        if (desktop == IntPtr.Zero) return "true";
        try { return Bool(!DesktopName(desktop).Equals("Default", StringComparison.OrdinalIgnoreCase)); }
        finally { CloseDesktop(desktop); }
    }

    // Without a name nothing tells whether the screen is locked: an error, never "unlocked".
    public static string DesktopName(IntPtr desktop)
    {
        StringBuilder name = new StringBuilder(256); int needed;
        if (!GetUserObjectInformationW(desktop, 2, name, name.Capacity * 2, out needed) || name.Length == 0)
            throw new Exception("Windows does not say whether the screen is locked. Try again.");
        return name.ToString();
    }

    // ---------- capture ----------
    public static string Capture(int x, int y, int w, int h)
    {
        Size();
        if (x < 0) { w += x; x = 0; }
        if (y < 0) { h += y; y = 0; }
        w = Math.Min(w, widthPx - x); h = Math.Min(h, heightPx - y);
        if (w <= 0 || h <= 0) throw new Exception("That part of the screen is outside the screen.");
        IntPtr screen = GetDC(IntPtr.Zero), dc = CreateCompatibleDC(screen), bitmap = IntPtr.Zero;
        try
        {
            BITMAPINFO info = new BITMAPINFO();
            info.header.biSize = Marshal.SizeOf(typeof(BITMAPINFOHEADER)); info.header.biWidth = w; info.header.biHeight = -h;
            info.header.biPlanes = 1; info.header.biBitCount = 32;
            IntPtr bits;
            bitmap = CreateDIBSection(screen, ref info, 0, out bits, IntPtr.Zero, 0);
            if (bitmap == IntPtr.Zero) throw new Exception("The screen cannot be captured now.");
            IntPtr old = SelectObject(dc, bitmap);
            // CAPTUREBLT (0x40000000) includes layered windows.
            if (!BitBlt(dc, 0, 0, w, h, screen, originX + x, originY + y, 0x00CC0020 | 0x40000000))
                throw new Exception("The screen cannot be captured now: it is locked or showing a secure prompt.");
            byte[] raw = new byte[w * h * 4];
            Marshal.Copy(bits, raw, 0, raw.Length);
            SelectObject(dc, old);
            using (MemoryStream packed = new MemoryStream())
            {
                using (DeflateStream z = new DeflateStream(packed, CompressionLevel.Fastest, true)) z.Write(raw, 0, raw.Length);
                return "{\"widthPx\":" + w + ",\"heightPx\":" + h + ",\"data\":\"" + Convert.ToBase64String(packed.ToArray()) + "\"}";
            }
        }
        finally
        {
            if (bitmap != IntPtr.Zero) DeleteObject(bitmap);
            DeleteDC(dc); ReleaseDC(IntPtr.Zero, screen);
        }
    }

    // ---------- the banner on the screen while an agent controls it ----------
    // A layered and click-through window: windows() (CanTakeClicks) and windowAt leave it out, and it dies with this process.
    [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }
    [StructLayout(LayoutKind.Sequential)] struct BLENDFUNCTION { public byte op, flags, alpha, format; }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowExW(int exStyle, string className, string title, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr module, IntPtr param);
    [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr h, IntPtr screen, ref POINT at, ref SIZE size, IntPtr source, ref POINT from, int key, ref BLENDFUNCTION blend, int flags);
    [DllImport("user32.dll")] static extern bool PeekMessageW(out MSG msg, IntPtr h, uint min, uint max, uint remove);
    [DllImport("user32.dll")] static extern bool PostThreadMessageW(uint thread, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref MSG msg);
    [DllImport("user32.dll")] static extern IntPtr SetTimer(IntPtr h, IntPtr id, uint ms, IntPtr proc);
    [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr h, uint affinity);
    [DllImport("gdi32.dll")] static extern int GetDeviceCaps(IntPtr dc, int index);

    static Thread bannerThread;
    static uint bannerThreadId;
    static readonly ManualResetEvent bannerReady = new ManualResetEvent(false);
    static readonly AutoResetEvent bannerDone = new AutoResetEvent(false);
    static volatile string bannerName; // null: no banner

    public static string ShowBanner(string name)
    {
        bannerName = name.Length > 60 ? name.Substring(0, 60) : name;
        if (bannerThread == null)
        {
            bannerThread = new Thread(BannerLoop);
            bannerThread.IsBackground = true;
            bannerThread.Start();
        }
        return RedrawBanner();
    }

    public static string HideBanner()
    {
        bannerName = null;
        return bannerThread == null ? "null" : RedrawBanner();
    }

    static string RedrawBanner()
    {
        if (!bannerReady.WaitOne(2000)) return "null";
        bannerDone.Reset();
        PostThreadMessageW(bannerThreadId, 0x8000, IntPtr.Zero, IntPtr.Zero);
        bannerDone.WaitOne(2000);
        return "null";
    }

    // Its own thread: drawing must never hold back the hooks that watch the person's input.
    static void BannerLoop()
    {
        MSG msg;
        PeekMessageW(out msg, IntPtr.Zero, 0, 0, 0); // Creates the queue before anyone posts to it.
        bannerThreadId = GetCurrentThreadId();
        SetTimer(IntPtr.Zero, IntPtr.Zero, 1000, IntPtr.Zero);
        bannerReady.Set();
        IntPtr window = IntPtr.Zero;
        int screenWidth = 0;
        while (GetMessageW(out msg, IntPtr.Zero, 0, 0) > 0)
        {
            bool isChange = msg.hwnd == IntPtr.Zero && msg.message == 0x8000;
            bool isTick = msg.hwnd == IntPtr.Zero && msg.message == 0x113;
            if (!isChange && !isTick) { DispatchMessageW(ref msg); continue; }
            try
            {
                string name = bannerName;
                if (isChange || (name != null && GetSystemMetrics(0) != screenWidth))
                {
                    IntPtr old = window;
                    screenWidth = GetSystemMetrics(0);
                    window = name == null ? IntPtr.Zero : DrawBanner(name);
                    if (old != IntPtr.Zero) DestroyWindow(old);
                }
                // Back above whatever became topmost since.
                else if (window != IntPtr.Zero) SetWindowPos(window, new IntPtr(-1), 0, 0, 0, 0, 0x13);
            }
            catch (Exception) { } // No banner is better than a dead host: Noyau's own banner and the stop shortcut stay.
            finally { if (isChange) bannerDone.Set(); }
        }
    }

    // A dark pill at the top centre of the primary screen, in the language of the person's Windows.
    static IntPtr DrawBanner(string name)
    {
        string language = System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName;
        string someone = language == "fr" ? "Un agent" : language == "es" ? "Un agente" : language == "de" ? "Ein Agent" : "An agent";
        string says = language == "fr" ? " contr\u00f4le cet ordinateur" : language == "es" ? " est\u00e1 controlando este equipo"
            : language == "de" ? " steuert diesen Computer" : " is controlling this computer";
        string hint = language == "fr" ? "Ctrl+Alt+\u00c9chap pour arr\u00eater" : language == "es" ? "Ctrl+Alt+Esc para detenerlo"
            : language == "de" ? "Ctrl+Alt+Esc zum Stoppen" : "Ctrl+Alt+Esc to stop";
        string[] parts = { "\u25cf", (name.Length > 0 ? name : someone) + says, hint };
        System.Drawing.Color[] colors = { System.Drawing.Color.FromArgb(0xff, 0x5d, 0x52), System.Drawing.Color.White, System.Drawing.Color.FromArgb(0xc9, 0xc9, 0xd1) };

        IntPtr screen = GetDC(IntPtr.Zero);
        float scale = GetDeviceCaps(screen, 88) / 96f;
        ReleaseDC(IntPtr.Zero, screen);
        float gap = 10 * scale, side = 14 * scale;
        using (System.Drawing.Font font = new System.Drawing.Font("Segoe UI", 13 * scale, System.Drawing.GraphicsUnit.Pixel))
        using (System.Drawing.StringFormat format = new System.Drawing.StringFormat(System.Drawing.StringFormat.GenericTypographic))
        {
            float[] widths = new float[parts.Length];
            float width = 2 * side + gap * (parts.Length - 1), line;
            using (System.Drawing.Bitmap scratch = new System.Drawing.Bitmap(1, 1))
            using (System.Drawing.Graphics g = System.Drawing.Graphics.FromImage(scratch))
            {
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                for (int n = 0; n < parts.Length; n++) { widths[n] = g.MeasureString(parts[n], font, 4000, format).Width; width += widths[n]; }
                line = font.GetHeight(g);
            }
            int w = (int)Math.Ceiling(width), h = (int)Math.Ceiling(line + 14 * scale);
            using (System.Drawing.Bitmap picture = new System.Drawing.Bitmap(w, h, System.Drawing.Imaging.PixelFormat.Format32bppPArgb))
            {
                using (System.Drawing.Graphics g = System.Drawing.Graphics.FromImage(picture))
                using (System.Drawing.Drawing2D.GraphicsPath pill = new System.Drawing.Drawing2D.GraphicsPath())
                using (System.Drawing.SolidBrush back = new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(0x1f, 0x1f, 0x23)))
                {
                    g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                    g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                    pill.AddArc(0, 0, h, h, 90, 180); pill.AddArc(w - h, 0, h, h, 270, 180); pill.CloseFigure();
                    g.FillPath(back, pill);
                    float x = side;
                    for (int n = 0; n < parts.Length; n++)
                    {
                        using (System.Drawing.SolidBrush ink = new System.Drawing.SolidBrush(colors[n])) g.DrawString(parts[n], font, ink, x, (h - line) / 2, format);
                        x += widths[n] + gap;
                    }
                }
                return PutBanner(picture, (GetSystemMetrics(0) - w) / 2, (int)(8 * scale));
            }
        }
    }

    static IntPtr PutBanner(System.Drawing.Bitmap picture, int left, int top)
    {
        // Topmost, layered, transparent to clicks, never activated, a tool window (no taskbar entry).
        const int STYLE = 0x8 | 0x80000 | 0x20 | 0x08000000 | 0x80;
        IntPtr window = CreateWindowExW(STYLE, "Static", "Noyau screen control", 0x80000000, left, top, picture.Width, picture.Height, IntPtr.Zero, IntPtr.Zero, GetModuleHandleW(null), IntPtr.Zero);
        if (window == IntPtr.Zero) return window;
        IntPtr screen = GetDC(IntPtr.Zero), dc = CreateCompatibleDC(screen), bitmap = IntPtr.Zero;
        bool isDrawn = false;
        try
        {
            bitmap = picture.GetHbitmap(System.Drawing.Color.FromArgb(0));
            IntPtr old = SelectObject(dc, bitmap);
            POINT at = new POINT(); at.x = left; at.y = top;
            POINT from = new POINT();
            SIZE size = new SIZE(); size.cx = picture.Width; size.cy = picture.Height;
            BLENDFUNCTION blend = new BLENDFUNCTION(); blend.alpha = 255; blend.format = 1;
            isDrawn = UpdateLayeredWindow(window, screen, ref at, ref size, dc, ref from, 0, ref blend, 2);
            SelectObject(dc, old);
        }
        finally
        {
            if (bitmap != IntPtr.Zero) DeleteObject(bitmap);
            DeleteDC(dc); ReleaseDC(IntPtr.Zero, screen);
        }
        // Out of screen captures (Windows 10 2004 and later), so that the agent sees what is under it.
        if (Environment.OSVersion.Version.Build >= 19041) SetWindowDisplayAffinity(window, 0x11);
        // Not ShowWindow: the first one of a hidden process is ignored. No move, no size, no activation, shown.
        SetWindowPos(window, new IntPtr(-1), 0, 0, 0, 0, 0x53);
        POINT middle = new POINT(); middle.x = left + picture.Width / 2; middle.y = top + picture.Height / 2;
        // A banner that would take the clicks is worse than none.
        if (isDrawn && GetAncestor(WindowFromPoint(middle), 2) != window) return window;
        DestroyWindow(window);
        return IntPtr.Zero;
    }

    // ---------- windows ----------
    static string Title(IntPtr h) { StringBuilder t = new StringBuilder(512); GetWindowTextW(h, t, t.Capacity); return t.ToString(); }

    static string App(IntPtr h)
    {
        uint pid; GetWindowThreadProcessId(h, out pid);
        string app = ProcessName(pid);
        if (!app.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)) return app;
        // A Store application (Settings, Calculator) sits in a frame of another process: the rules must see the real one.
        string inner = "";
        EnumChildWindows(h, delegate(IntPtr child, IntPtr p)
        {
            uint childPid; GetWindowThreadProcessId(child, out childPid);
            if (childPid == pid) return true;
            inner = ProcessName(childPid);
            return inner.Length == 0;
        }, IntPtr.Zero);
        return inner.Length > 0 ? inner : app;
    }

    static string ProcessName(uint pid)
    {
        IntPtr p = OpenProcess(0x1000, false, pid);
        if (p == IntPtr.Zero) return "";
        try
        {
            StringBuilder name = new StringBuilder(1024); int size = name.Capacity;
            if (!QueryFullProcessImageNameW(p, 0, name, ref size)) return "";
            string file = Path.GetFileNameWithoutExtension(name.ToString());
            return file;
        }
        finally { CloseHandle(p); }
    }

    static readonly string[] DESKTOP_PARTS = { "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd" };

    // Topmost first. Dialogs, tool windows and windows without a title count too: the rules must see whatever is in front or
    // under the pointer, and a password manager's dialog is one of them.
    // front is kept whatever it is, at its own place: put first, the desktop would seem to cover every window.
    static List<IntPtr> Listed(IntPtr front)
    {
        List<IntPtr> found = new List<IntPtr>();
        EnumWindows(delegate(IntPtr h, IntPtr p)
        {
            if (h == front || (found.Count < 200 && CanTakeClicks(h))) found.Add(h);
            return true;
        }, IntPtr.Zero);
        // EnumWindows leaves out Start and the search, which Windows draws above every window. A closed one can keep the front.
        if (front != IntPtr.Zero && !found.Contains(front)) found.Insert(CanTakeClicks(front) ? 0 : found.Count, front);
        return found;
    }

    static bool CanTakeClicks(IntPtr h)
    {
        if (!IsWindowVisible(h)) return false;
        const int CLICKS_PASS = 0x80000 | 0x20; // Layered and transparent; transparent alone still takes the click.
        if ((GetWindowLongW(h, -20) & CLICKS_PASS) == CLICKS_PASS) return false;
        int cloaked; if (DwmGetWindowAttribute(h, 13, out cloaked, 4) == 0 && cloaked != 0) return false;
        StringBuilder name = new StringBuilder(64); GetClassNameW(h, name, name.Capacity);
        if (Array.IndexOf(DESKTOP_PARTS, name.ToString()) >= 0) return false;
        RECT r; Box(h, out r);
        return r.right - r.left >= 2 && r.bottom - r.top >= 2;
    }

    static string Box(IntPtr h, out RECT r)
    {
        if (IsIconic(h))
        {
            WINDOWPLACEMENT wp = new WINDOWPLACEMENT(); wp.length = Marshal.SizeOf(typeof(WINDOWPLACEMENT));
            GetWindowPlacement(h, ref wp); r = wp.rcNormal; return "min";
        }
        if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0) GetWindowRect(h, out r);
        return "";
    }

    delegate string Reader();
    static Thread slowRead;

    // An application changing page can leave an accessibility call unanswered for 20 seconds: give up on it, and ask nothing
    // more until it has come back.
    static string Bounded(Reader read, int limitMs, string otherwise)
    {
        if (slowRead != null && slowRead.IsAlive) return otherwise;
        string result = otherwise;
        Thread worker = new Thread(delegate() { try { result = read(); } catch (Exception) { } });
        worker.IsBackground = true;
        worker.SetApartmentState(ApartmentState.MTA);
        worker.Start();
        if (worker.Join(limitMs)) return result;
        slowRead = worker;
        return otherwise;
    }

    // A Store application keeps one title whatever it shows ("Settings"): its breadcrumb names the panel, which the shared
    // rules read in the title to ask for a confirmation on the sensitive ones.
    static string Breadcrumb(IntPtr h)
    {
        StringBuilder name = new StringBuilder(64); GetClassNameW(h, name, name.Capacity);
        if (name.ToString() != "ApplicationFrameWindow") return "";
        LetPressAct();
        return Bounded(delegate() { return ReadBreadcrumb(h); }, 1500, "");
    }

    static string ReadBreadcrumb(IntPtr h)
    {
        try
        {
            StringBuilder path = new StringBuilder();
            foreach (AutomationElement e in AutomationElement.FromHandle(h).FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ClassNameProperty, "Microsoft.UI.Xaml.Controls.BreadcrumbBarItem")))
            {
                string part = e.Current.Name;
                if (!string.IsNullOrEmpty(part)) path.Append(" - ").Append(part);
            }
            return path.ToString();
        }
        catch (Exception) { return ""; }
    }

    // The Settings app gives its pages no id, but names its controls SystemSettings_<Category>_<Setting>_<Control>, also those
    // scrolled out of view: the distinct Category_Setting pairs tell the page. picture is the heading as drawn on the screen.
    public static string Panel(long id)
    {
        LetPressAct();
        return Bounded(delegate() { return ReadPanel(id); }, 1500, "{\"pairs\":\"\",\"picture\":\"\"}");
    }

    static bool IsUncovered(IntPtr h, System.Windows.Rect heading, int right)
    {
        for (int x = (int)heading.X + 1; x < right - 8; x += 40)
            for (int part = 1; part < 4; part++)
            {
                POINT p = new POINT(); p.x = x; p.y = (int)(heading.Y + heading.Height * part / 4);
                if (GetAncestor(WindowFromPoint(p), 2) != h) return false;
            }
        return true;
    }

    static string ReadPanel(long id)
    {
        List<string> pairs = new List<string>();
        CacheRequest cache = new CacheRequest(); cache.Add(AutomationElement.AutomationIdProperty); cache.Add(AutomationElement.BoundingRectangleProperty); cache.TreeScope = TreeScope.Element;
        AutomationElementCollection found; System.Windows.Rect heading = System.Windows.Rect.Empty;
        using (cache.Activate())
            found = AutomationElement.FromHandle(new IntPtr(id)).FindAll(TreeScope.Descendants, new NotCondition(new PropertyCondition(AutomationElement.AutomationIdProperty, "")));
        foreach (AutomationElement e in found)
        {
            if (e.Cached.AutomationId == "PermanentNavigationViewBreadcrumbBar") heading = e.Cached.BoundingRectangle;
            string[] parts = e.Cached.AutomationId.Split('_');
            if (parts[0] != "SystemSettings" || parts.Length < 2) continue;
            string pair = parts.Length > 2 ? parts[1] + "_" + parts[2] : parts[1];
            if (!pairs.Contains(pair)) pairs.Add(pair);
        }
        pairs.Sort(StringComparer.Ordinal);
        string picture = "";
        RECT box; Box(new IntPtr(id), out box);
        // Up to the edge of the window, so that a page is cut out of the screen the same way whatever the next heading's width.
        // Under another window the screen shows that window: no picture, so the page cannot be told.
        if (!heading.IsEmpty && heading.Height >= 1 && box.right - heading.X >= 1 && IsUncovered(new IntPtr(id), heading, box.right))
            using (System.Security.Cryptography.SHA256 sha = System.Security.Cryptography.SHA256.Create())
                picture = Convert.ToBase64String(sha.ComputeHash(Encoding.ASCII.GetBytes(Capture((int)heading.X - originX, (int)heading.Y - originY, box.right - (int)heading.X, (int)heading.Height))));
        return "{\"pairs\":" + Str(string.Join(" ", pairs.ToArray())) + ",\"picture\":" + Str(picture) + "}";
    }

    static string Describe(IntPtr h, IntPtr active, string app)
    {
        RECT r; string min = Box(h, out r);
        return "{\"id\":" + h.ToInt64() + ",\"title\":" + Str(Title(h) + (h == active ? Breadcrumb(h) : "")) + ",\"app\":" + Str(app) + ",\"x\":" + (r.left - originX) + ",\"y\":" + (r.top - originY)
            + ",\"width\":" + (r.right - r.left) + ",\"height\":" + (r.bottom - r.top) + ",\"isActive\":" + Bool(h == active) + ",\"isMinimized\":" + Bool(min == "min") + "}";
    }

    // While a window opens or closes, Windows has none in front, for a moment or until somebody picks one.
    static IntPtr Front()
    {
        for (int waited = 0; ; waited += 20)
        {
            IntPtr h = GetAncestor(GetForegroundWindow(), 2);
            if (h != IntPtr.Zero || waited >= 500) return h;
            Thread.Sleep(20);
        }
    }

    public static string Windows()
    {
        Size();
        // The window that has the keyboard is always named: without it the rules would judge nothing. It can close or change
        // while the list is built: one more try, then no list. With none in front no window is active: the agent picks one,
        // and AssertKeyboard refuses its keys until then.
        string reason = "";
        for (int attempt = 0; attempt < 2; attempt++)
        {
            if (attempt > 0) Thread.Sleep(50);
            IntPtr active = Front();
            string front = "";
            List<string> items = new List<string>();
            foreach (IntPtr h in Listed(active))
            {
                string app = App(h);
                if (h == active) front = app;
                items.Add(Describe(h, active, app));
            }
            if ((active == IntPtr.Zero || front.Length > 0) && GetAncestor(GetForegroundWindow(), 2) == active)
            {
                isKeyboardUnnamed = active == IntPtr.Zero;
                return "[" + string.Join(",", items.ToArray()) + "]";
            }
            reason = active != IntPtr.Zero && front.Length == 0 ? "its program is unknown" : "it keeps changing";
        }
        throw new Exception("Windows does not say which window is in front (" + reason + ").");
    }

    // The window Windows itself gives a click to: a see-through one on top lets it pass. Never an accessibility read here.
    public static string WindowAt(int x, int y)
    {
        POINT p = new POINT(); p.x = x + originX; p.y = y + originY;
        IntPtr h = GetAncestor(WindowFromPoint(p), 2);
        if (h == IntPtr.Zero) return "null";
        string app = App(h);
        if (app.Length == 0) throw new Exception("Windows does not say which program is under this point.");
        return "{\"id\":" + h.ToInt64() + ",\"title\":" + Str(Title(h)) + ",\"app\":" + Str(app) + "}";
    }

    static readonly string[] SHELL_PANELS = { "startmenuexperiencehost", "searchhost", "searchapp", "searchui", "shellexperiencehost", "shellhost" };

    static void Tap(ushort vk, uint flags)
    {
        List<INPUT> l = new List<INPUT>(); l.Add(Key(vk, (ushort)MapVirtualKeyW(vk, 0), flags));
        try { Send(l); } catch (Exception) { }
    }

    static bool IsShellPanel(IntPtr h)
    {
        uint pid; GetWindowThreadProcessId(h, out pid);
        try { return Array.IndexOf(SHELL_PANELS, Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant()) >= 0; } catch (Exception) { return false; }
    }

    // Raises the window without activating it, then clicks an empty part of its title bar and puts the pointer back.
    static bool ClickCaption(IntPtr h)
    {
        if ((GetWindowLongW(h, -20) & 8) == 0) { SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x13); SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x13); }
        Thread.Sleep(120);
        RECT r; if (!GetWindowRect(h, out r)) return false;
        for (int y = r.top + 6; y < Math.Min(r.bottom, r.top + 60); y += 6)
        {
            for (int x = (r.left + r.right) / 2; x < r.right - 4; x += 12)
            {
                POINT p = new POINT(); p.x = x; p.y = y; IntPtr hit;
                if (GetAncestor(WindowFromPoint(p), 2) != h) continue;
                if (SendMessageTimeoutW(h, 0x84, IntPtr.Zero, new IntPtr((y << 16) | (x & 0xffff)), 2, 200, out hit) == IntPtr.Zero) return false;
                if (hit.ToInt64() != 2) continue;
                POINT back; GetCursorPos(out back);
                Move(x - originX, y - originY); Button("left", true); Button("left", false); Thread.Sleep(60);
                Move(back.x - originX, back.y - originY);
                return true;
            }
        }
        return false;
    }

    // Only a window seen in front gives the keyboard back: after a refused focus the rules still have not judged the one there.
    static bool IsInFront(IntPtr h)
    {
        IntPtr front = GetAncestor(GetForegroundWindow(), 2);
        if (front == IntPtr.Zero || front != GetAncestor(h, 2)) return false;
        isKeyboardUnnamed = false;
        return true;
    }

    public static string Focus(long id)
    {
        AssertNotStopped();
        IntPtr h = new IntPtr(id);
        if (!IsWindow(h)) return "false";
        if (IsIconic(h)) ShowWindow(h, 9);
        if (IsInFront(h)) return "true";
        for (int attempt = 0; attempt < 3; attempt++)
        {
            IntPtr front = GetForegroundWindow(); uint pid;
            // While Start, Search or a taskbar panel is open Windows refuses the front to every other window: Escape closes it.
            if (attempt == 1)
            {
                if (!IsShellPanel(front)) continue;
                Tap(0x1B, 0); Tap(0x1B, KEYEVENTF_KEYUP); Thread.Sleep(400); front = GetForegroundWindow();
            }
            // After a search Windows can refuse every program until the person picks a window: do it the way they would.
            if (attempt == 2 && !ClickCaption(h)) return "false";
            uint frontThread = GetWindowThreadProcessId(front, out pid), own = GetCurrentThreadId();
            if (attempt == 2) frontThread = 0;
            bool attached = frontThread != 0 && frontThread != own && AttachThreadInput(own, frontThread, true);
            if (attempt < 2) { BringWindowToTop(h); SetForegroundWindow(h); }
            if (attached) AttachThreadInput(own, frontThread, false);
            for (int wait = 0; wait < 10; wait++)
            {
                Thread.Sleep(20);
                if (IsInFront(h)) return "true";
                if (!IsWindow(h)) return "false";
            }
        }
        return "false";
    }

    // ---------- shutting down, restarting, logging out ----------
    // Windows gives its menu entries no id, only translated names: the window that shows them and what it is made of decide.
    // Seen on Windows 11 build 26200 in English only; a menu of these windows with other contents asks for the card.
    static string ClassOf(IntPtr h) { StringBuilder name = new StringBuilder(64); GetClassNameW(h, name, name.Capacity); return name.ToString(); }

    static List<IntPtr> Shown(string className)
    {
        List<IntPtr> found = new List<IntPtr>(); IntPtr h = IntPtr.Zero;
        for (int n = 0; n < 1000 && (h = FindWindowExW(IntPtr.Zero, h, className, null)) != IntPtr.Zero; n++)
        {
            int cloaked; if (!IsWindowVisible(h) || (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0)) continue;
            found.Add(h);
        }
        return found;
    }

    static bool IsPowerOffered()
    {
        // "Shut Down Windows" (Alt+F4 on the desktop): its list and the sentence that explains the choice. Under another window
        // it can still have the keyboard.
        foreach (IntPtr h in Shown("#32770"))
            if (GetDlgItem(h, 2002) != IntPtr.Zero && ClassOf(GetDlgItem(h, 2001)) == "ComboBox" && App(h).Equals("explorer", StringComparison.OrdinalIgnoreCase)) return true;
        foreach (IntPtr shown in Shown("Xaml_WindowedPopupClass"))
        {
            IntPtr h = shown; string app = App(h).ToLowerInvariant();
            if (app.Length == 0) throw new Exception("Windows does not say which program shows this menu. Try again.");
            // Start's power list and account menu look like its other small menus: any of them counts.
            if (app == "startmenuexperiencehost") return true;
            if (app != "explorer") continue;
            // Win+X, or another menu of the taskbar: what it is made of can change with the version, so only a tooltip is nothing
            // to choose. One typed text can open the submenu of Win+X and use it ("uu"): it counts while closed too.
            // Step by step from the window: right after the menu opens, FindAll fails with E_UNEXPECTED where this works.
            string kind = Bounded(delegate()
            {
                AutomationElement popup = TreeWalker.RawViewWalker.GetFirstChild(AutomationElement.FromHandle(h));
                AutomationElement content = popup == null ? null : TreeWalker.RawViewWalker.GetFirstChild(popup);
                return content == null ? "" : content.Current.ControlType == ControlType.ToolTip ? "tooltip" : "choice";
            }, 1500, "");
            if (kind.Length == 0) throw new Exception("Windows does not say what this system menu offers. Try again.");
            if (kind == "choice") return true;
        }
        // The same menus as older versions draw them.
        string front = ClassOf(GetAncestor(GetForegroundWindow(), 2));
        if (front == "Shell_TrayWnd" || front == "Shell_SecondaryTrayWnd")
            foreach (IntPtr h in Shown("#32768")) if (App(h).Equals("explorer", StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }

    static bool IsShellWindow(IntPtr h) { return h == IntPtr.Zero || Array.IndexOf(DESKTOP_PARTS, ClassOf(h)) >= 0 || IsShellPanel(h); }

    static bool IsShellInFront() { return IsShellWindow(GetAncestor(GetForegroundWindow(), 2)); }

    // A menu or dialog takes a moment to appear after the click or the keys that open it: no "false" before that.
    // After a press in an application there is nothing to wait for.
    public static string PowerChoice()
    {
        for (;;)
        {
            int sincePress = Environment.TickCount - lastPress;
            bool isOpening = sincePress >= 0 && sincePress < openingMs;
            // A menu is on the screen a little before what it is made of can be read.
            try { if (IsPowerOffered()) return "true"; } catch (Exception) { if (!isOpening) throw; }
            if (!isOpening) return "false";
            Thread.Sleep(40);
        }
    }

    // ---------- accessibility ----------
    static readonly string[] BROWSERS = { "chrome", "msedge", "brave", "firefox", "vivaldi", "opera", "chromium" };

    static bool IsBrowser(string app) { return Array.IndexOf(BROWSERS, app.ToLowerInvariant()) >= 0; }

    // Browsers show an address without its scheme: a place on this computer or with a port is plain http, the rest https.
    static string WithScheme(string url)
    {
        if (url.Length == 0 || url.IndexOf(' ') >= 0 || url.IndexOf("://") > 0) return url;
        string[] kept = { "about:", "data:", "chrome:", "edge:", "file:", "view-source:", "blob:", "javascript:", "brave:", "opera:", "vivaldi:" };
        foreach (string prefix in kept) if (url.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return url;
        string host = url;
        int cut = host.IndexOfAny(new char[] { '/', '?', '#' });
        if (cut >= 0) host = host.Substring(0, cut);
        bool isLocal = host.StartsWith("localhost", StringComparison.OrdinalIgnoreCase) || host.StartsWith("[") || host.IndexOf(':') > 0
            || System.Text.RegularExpressions.Regex.IsMatch(host, @"^\d+\.\d+\.\d+\.\d+");
        return (isLocal ? "http://" : "https://") + url;
    }

    static string UrlOf(IntPtr h)
    {
        try
        {
            AutomationElement root = AutomationElement.FromHandle(h);
            AutomationElement bar = root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.ClassNameProperty, "OmniboxViewViews"));
            if (bar == null) bar = root.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.AutomationIdProperty, "urlbar-input"));
            if (bar == null) return "";
            object pattern;
            if (!bar.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) return "";
            string url = ((ValuePattern)pattern).Current.Value ?? "";
            return WithScheme(url);
        }
        catch (Exception) { return ""; }
    }

    public static string ChromeWindows()
    {
        LetPressAct();
        Size();
        IntPtr active = GetAncestor(GetForegroundWindow(), 2);
        List<string> items = new List<string>();
        foreach (IntPtr h in Listed(IntPtr.Zero))
        {
            if (!IsBrowser(App(h))) continue;
            RECT r; Box(h, out r);
            items.Add("{\"id\":" + h.ToInt64() + ",\"title\":" + Str(Title(h)) + ",\"url\":" + Str(UrlOf(h)) + ",\"x\":" + (r.left - originX) + ",\"y\":" + (r.top - originY)
                + ",\"width\":" + (r.right - r.left) + ",\"height\":" + (r.bottom - r.top) + ",\"active\":" + Bool(h == active) + "}");
        }
        return "{\"windows\":[" + string.Join(",", items.ToArray()) + "]}";
    }

    static string Tag(ControlType t)
    {
        if (t == ControlType.Button || t == ControlType.SplitButton) return "button";
        if (t == ControlType.Hyperlink) return "link";
        if (t == ControlType.Edit || t == ControlType.Document) return "input";
        if (t == ControlType.CheckBox) return "checkbox";
        if (t == ControlType.RadioButton) return "radio";
        if (t == ControlType.ComboBox) return "select";
        if (t == ControlType.MenuItem) return "menuitem";
        if (t == ControlType.TabItem) return "tab";
        if (t == ControlType.ListItem) return "option";
        if (t == ControlType.TreeItem) return "treeitem";
        if (t == ControlType.Slider) return "slider";
        if (t == ControlType.Spinner) return "spinner";
        return "";
    }

    static bool IsIcon(string label)
    {
        foreach (char c in label) if (c < '\uE000' || c > '\uF8FF') return false;
        return label.Length > 0;
    }

    // In some pages of the Windows Settings the button of a row is named by the character of its icon font, and the row, a
    // group around it, has the name. A group with several such buttons (a toolbar) names none of them: they keep the icon.
    // Keyed by position: comparing two elements asks the application.
    static Dictionary<int, string> NamesAround(AutomationElementCollection controls, out bool isIncomplete)
    {
        isIncomplete = false;
        Dictionary<string, int> only = new Dictionary<string, int>();
        Dictionary<int, string> names = new Dictionary<int, string>();
        CacheRequest cache = new CacheRequest(); cache.Add(AutomationElement.NameProperty); cache.Add(AutomationElement.ControlTypeProperty);
        Stopwatch spent = Stopwatch.StartNew(); // Each group is one more question to the application: 800 ms for the whole page (7 took up to 262).
        for (int n = 0; n < controls.Count; n++)
        {
            AutomationElement e = controls[n];
            if (e.Cached.IsPassword || !IsIcon(e.Cached.Name ?? "")) continue;
            // Cut short, a toolbar could pass for a row: no name at all then.
            if (spent.ElapsedMilliseconds > 800) { isIncomplete = true; return new Dictionary<int, string>(); }
            try
            {
                AutomationElement group = TreeWalker.ControlViewWalker.GetParent(e, cache);
                if (group == null || group.Cached.ControlType != ControlType.Group) continue;
                string name = group.Cached.Name ?? "", id = string.Join(".", group.GetRuntimeId());
                int other;
                if (only.TryGetValue(id, out other)) { names.Remove(other); continue; }
                only[id] = n;
                if (name.Length == 0 || IsIcon(name)) continue;
                if (group.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.IsPasswordProperty, true)) == null) names[n] = name;
            }
            catch (Exception) { isIncomplete = true; }
        }
        return names;
    }

    // The entries of the browser's own list open over the page, none when there is none. It draws the earlier entries of a field
    // in a window of its own, above the one it belongs to. A drop-down list of the page has one too, but its entries are in the page.
    static List<string> OpenList(IntPtr browser, AutomationElement window)
    {
        foreach (IntPtr h in Listed(IntPtr.Zero))
        {
            if (h == browser) break;
            if (GetAncestor(h, 3) != browser) continue;
            try
            {
                AutomationElement popup = AutomationElement.FromHandle(h);
                List<string> entries = EntriesOf(popup);
                if (entries.Count > 0 && popup.FindFirst(TreeScope.Subtree, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document)) == null) return entries;
            }
            catch (Exception) { } // Closed while it was read.
        }
        // The addresses are drawn inside the browser's window. They are open only while the address bar has the focus: without it,
        // the whole page is not searched for them.
        try
        {
            if (AutomationElement.FocusedElement.Current.ClassName == "OmniboxViewViews")
            {
                AutomationElement frame = window.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.ClassNameProperty, "RoundedOmniboxResultsFrame"));
                if (frame != null && !frame.Current.IsOffscreen) return EntriesOf(frame);
            }
        }
        catch (Exception) { }
        return new List<string>();
    }

    static List<string> EntriesOf(AutomationElement list)
    {
        List<string> entries = new List<string>(); System.Windows.Rect last = System.Windows.Rect.Empty;
        foreach (AutomationElement e in list.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem)))
        {
            System.Windows.Rect box = e.Current.BoundingRectangle;
            // Chrome puts an entry inside another one with the same text: only the outer one counts.
            if (e.Current.IsOffscreen || box.IsEmpty || box.Width < 1 || box.Height < 1 || last.Contains(box)) continue;
            last = box;
            string label = e.Current.Name ?? "";
            if (label.Length > 120) label = label.Substring(0, 120);
            entries.Add("{\"tag\":\"option\",\"type\":\"option\",\"label\":" + Str(label) + ",\"x\":" + (int)Math.Round(box.X + box.Width / 2 - originX) + ",\"y\":" + (int)Math.Round(box.Y + box.Height / 2 - originY)
                + ",\"width\":" + (int)Math.Round(box.Width) + ",\"height\":" + (int)Math.Round(box.Height) + ",\"inBrowserList\":true}");
        }
        return entries;
    }

    public static string ReadPage(string wanted)
    {
        LetPressAct();
        Size();
        IntPtr h = IntPtr.Zero;
        if (string.IsNullOrEmpty(wanted)) h = GetAncestor(GetForegroundWindow(), 2);
        else foreach (IntPtr w in Listed(IntPtr.Zero)) if (IsBrowser(App(w)) && Title(w) == wanted) { h = w; break; }
        if (h == IntPtr.Zero) return "{\"note\":" + Str(string.IsNullOrEmpty(wanted) ? "No window is in front." : "No browser window has this title.") + "}";
        try
        {
            AutomationElement window = AutomationElement.FromHandle(h);
            AutomationElement scope = window;
            bool isBrowser = IsBrowser(App(h));
            List<string> openList = new List<string>();
            if (isBrowser)
            {
                // Chrome 159 calls the icon of its address bar a document too while the bar is in use, and it comes before the page.
                AutomationElement document = window.FindFirst(TreeScope.Descendants, new AndCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document),
                    new NotCondition(new PropertyCondition(AutomationElement.ClassNameProperty, "LocationIconView"))));
                if (document != null) { scope = document; openList = OpenList(h, window); }
            }
            CacheRequest cache = new CacheRequest();
            cache.Add(AutomationElement.NameProperty); cache.Add(AutomationElement.ControlTypeProperty); cache.Add(AutomationElement.BoundingRectangleProperty);
            cache.Add(AutomationElement.IsOffscreenProperty); cache.Add(AutomationElement.IsPasswordProperty); cache.Add(AutomationElement.HelpTextProperty);
            cache.Add(TogglePattern.ToggleStateProperty); cache.Add(SelectionItemPattern.IsSelectedProperty); cache.Add(ValuePattern.ValueProperty);
            cache.TreeScope = TreeScope.Element;
            Condition controlsOnly = new OrCondition(
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.SplitButton),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Hyperlink), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.CheckBox), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.RadioButton),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ComboBox), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TreeItem), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Slider),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Spinner), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
            AutomationElementCollection controls, texts;
            using (cache.Activate())
            {
                controls = scope.FindAll(TreeScope.Descendants, controlsOnly);
                texts = scope.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text));
            }
            List<string> shown = new List<string>(openList), hidden = new List<string>();
            bool isIncomplete; Dictionary<int, string> around = NamesAround(controls, out isIncomplete);
            for (int n = 0; n < controls.Count; n++)
            {
                AutomationElement e = controls[n];
                string tag = Tag(e.Cached.ControlType);
                // In a browser the documents are the page and its frames, not fields.
                if (isBrowser && e.Cached.ControlType == ControlType.Document) continue;
                System.Windows.Rect box = e.Cached.BoundingRectangle;
                if (tag == "" || box.IsEmpty || double.IsInfinity(box.Width) || box.Width < 1 || box.Height < 1) continue;
                bool offscreen = e.Cached.IsOffscreen, password = e.Cached.IsPassword;
                string label = e.Cached.Name;
                if (string.IsNullOrEmpty(label)) label = e.Cached.HelpText;
                if (label == null) label = "";
                string row;
                if (around.TryGetValue(n, out row)) label = row;
                if (label.Length > 120) label = label.Substring(0, 120);
                StringBuilder j = new StringBuilder("{\"tag\":" + Str(tag) + ",\"type\":" + Str(tag == "input" ? (password ? "password" : "text") : tag) + ",\"label\":" + Str(label));
                j.Append(",\"x\":" + (int)Math.Round(box.X + box.Width / 2 - originX) + ",\"y\":" + (int)Math.Round(box.Y + box.Height / 2 - originY));
                j.Append(",\"width\":" + (int)Math.Round(box.Width) + ",\"height\":" + (int)Math.Round(box.Height));
                object toggle = e.GetCachedPropertyValue(TogglePattern.ToggleStateProperty), selected = e.GetCachedPropertyValue(SelectionItemPattern.IsSelectedProperty);
                if (toggle is ToggleState) j.Append(",\"checked\":" + Bool((ToggleState)toggle == ToggleState.On));
                else if (selected is bool && (tag == "radio" || tag == "option" || tag == "tab")) j.Append(",\"checked\":" + Bool((bool)selected));
                if (tag == "input" && !password)
                {
                    object value = e.GetCachedPropertyValue(ValuePattern.ValueProperty);
                    string text = value as string;
                    if (!string.IsNullOrEmpty(text)) j.Append(",\"value\":" + Str(text.Length > 200 ? text.Substring(0, 200) : text));
                }
                if (offscreen) j.Append(",\"hidden\":true");
                j.Append("}");
                (offscreen ? hidden : shown).Add(j.ToString());
            }
            List<string> all = shown;
            foreach (string item in hidden) all.Add(item);
            if (all.Count > 400) all.RemoveRange(400, all.Count - 400);

            StringBuilder text2 = new StringBuilder(); string previous = null;
            foreach (AutomationElement e in texts)
            {
                string name = e.Cached.Name;
                if (string.IsNullOrEmpty(name) || name == previous || e.Cached.IsOffscreen) continue;
                previous = name;
                if (text2.Length + name.Length > 8000) break;
                text2.Append(name).Append('\n');
            }
            return "{\"title\":" + Str(Title(h)) + ",\"url\":" + Str(IsBrowser(App(h)) ? UrlOf(h) : "") + ",\"text\":" + Str(text2.ToString().TrimEnd()) + ",\"controls\":[" + string.Join(",", all.ToArray()) + "]"
                + (openList.Count > 0 ? ",\"hasOpenList\":true" : "")
                + (isIncomplete ? ",\"note\":" + Str("Some buttons are named by an icon only, because their row names could not be read in time: use a screenshot to tell them apart.") : "") + "}";
        }
        catch (Exception e)
        {
            return "{\"note\":" + Str("The accessibility service did not answer: use screenshots. (" + e.Message + ")") + "}";
        }
    }

    public static string IsPasswordFocused()
    {
        LetPressAct();
        // The focused element can vanish while it is read: one more try, then an error, never "no".
        for (int attempt = 0; ; attempt++)
        {
            try { AutomationElement e = AutomationElement.FocusedElement; return Bool(e != null && e.Current.IsPassword); }
            catch (Exception) { if (attempt == 1) throw new Exception("Windows does not say whether a password field has the focus."); }
            Thread.Sleep(50);
        }
    }

    // The text of the focused editable field, null when it is not one, is a password or cannot say.
    public static string FieldValue()
    {
        LetPressAct();
        try
        {
            AutomationElement e = AutomationElement.FocusedElement;
            if (e == null || e.Current.IsPassword) return "null";
            ControlType type = e.Current.ControlType;
            object pattern;
            bool hasValue = e.TryGetCurrentPattern(ValuePattern.Pattern, out pattern);
            if (hasValue && ((ValuePattern)pattern).Current.IsReadOnly) return "null";
            if (!hasValue && type != ControlType.Edit && type != ControlType.Document) return "null";
            string value = hasValue ? ((ValuePattern)pattern).Current.Value : "";
            if (string.IsNullOrEmpty(value) && e.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) value = ((TextPattern)pattern).DocumentRange.GetText(200000);
            else if (!hasValue) return "null";
            return Str(value ?? "");
        }
        catch (Exception) { return "null"; }
    }

    public static string ValueAt(int x, int y)
    {
        LetPressAct();
        try
        {
            AutomationElement e = AutomationElement.FromPoint(new System.Windows.Point(x + originX, y + originY));
            if (e == null || e.Current.IsPassword) return Str("");
            object pattern;
            if (e.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) { string v = ((ValuePattern)pattern).Current.Value; if (!string.IsNullOrEmpty(v)) return Str(v); }
            if (e.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) return Str(((TextPattern)pattern).DocumentRange.GetText(4000));
            return Str(e.Current.Name);
        }
        catch (Exception) { return Str(""); }
    }
}
'@

[Console]::InputEncoding = [System.Text.Encoding]::ASCII
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $q = $line | ConvertFrom-Json
  try {
    $result = switch ($q.cmd) {
      'init' {
        # From WSL the program inherits the rights of whatever first opened WSL.
        if ($q.refuseElevated -and [N]::IsElevatedByUac()) { throw 'Noyau does not act on Windows as administrator, and WSL was opened from an administrator window. Restart Windows, sign in, and let Noyau start WSL.' }
        [N]::Init()
      }
      'size' { [N]::Size() }
      'locked' { [N]::IsLocked() }
      'capture' { [N]::Capture([int]$q.x, [int]$q.y, [int]$q.width, [int]$q.height) }
      'pointer' { [N]::Pointer() }
      'move' { [N]::Move([int]$q.x, [int]$q.y) }
      'button' { [N]::Button([string]$q.name, [bool]$q.isDown) }
      'wheel' { [N]::Wheel([int]$q.notches) }
      'keys' { [N]::Keys([int[]]@($q.vks), [bool[]]@($q.downs)) }
      'scan' { [N]::ScanChar([string]$q.text) }
      'text' { [N]::Text([string]$q.text) }
      'release' { [N]::ReleaseAll() }
      'banner' { if ($q.isShown) { [N]::ShowBanner([string]$q.name) } else { [N]::HideBanner() } }
      'windows' { [N]::Windows() }
      'panel' { [N]::Panel([long]$q.window) }
      'power' { [N]::PowerChoice() }
      'windowAt' { [N]::WindowAt([int]$q.x, [int]$q.y) }
      'focus' { [N]::Focus([long]$q.window) }
      'password' { [N]::IsPasswordFocused() }
      'field' { [N]::FieldValue() }
      'page' { [N]::ReadPage($null) }
      'pageOf' { [N]::ReadPage([string]$q.title) }
      'chrome' { [N]::ChromeWindows() }
      'value' { [N]::ValueAt([int]$q.x, [int]$q.y) }
      default { throw "unknown command $($q.cmd)" }
    }
    [N]::Reply($q.id, [string]$result)
  } catch {
    $message = $_.Exception.Message
    if ($_.Exception.InnerException) { $message = $_.Exception.InnerException.Message }
    [N]::Fail($q.id, $message)
  }
}
