#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shellapi.h>
#include <string>
#include "resource.h"

#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "user32.lib")

namespace {

constexpr UINT WM_TRAYICON = WM_APP + 1;
constexpr UINT ID_TRAY_OPEN = 1001;
constexpr UINT ID_TRAY_EXIT = 1002;
constexpr wchar_t kAppUrl[] = L"http://127.0.0.1:8080/";
constexpr wchar_t kMutexName[] = L"Local\\LootGoblinVodkaTrackerLauncherMutex";

HANDLE g_serverProcess = nullptr;
HANDLE g_jobObject = nullptr;
NOTIFYICONDATAW g_nid{};
UINT g_msgTaskbarCreated = 0;
HICON g_iconBig = nullptr;
HICON g_iconSmall = nullptr;

void AddTrayIcon(HWND hwnd) {
    g_nid.cbSize = sizeof(g_nid);
    g_nid.hWnd = hwnd;
    g_nid.uID = 1;
    g_nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
    g_nid.uCallbackMessage = WM_TRAYICON;
    g_nid.hIcon = g_iconSmall ? g_iconSmall : LoadIconW(nullptr, IDI_APPLICATION);
    lstrcpynW(g_nid.szTip, L"LootGoblin Tracker — Click to open GTA VI map", ARRAYSIZE(g_nid.szTip));
    Shell_NotifyIconW(NIM_ADD, &g_nid);
}

bool IsServerListening(unsigned short port = 8080) {
    WSADATA wsa{};
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return false;
    SOCKET s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == INVALID_SOCKET) {
        WSACleanup();
        return false;
    }
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(port);
    inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr);

    u_long nonBlocking = 1;
    ioctlsocket(s, FIONBIO, &nonBlocking);
    connect(s, reinterpret_cast<sockaddr*>(&addr), sizeof(addr));

    fd_set writeSet{};
    FD_ZERO(&writeSet);
    FD_SET(s, &writeSet);
    timeval tv{0, 250000}; // 250ms
    bool ok = select(0, nullptr, &writeSet, nullptr, &tv) > 0;
    if (ok) {
        int soErr = 0;
        int len = sizeof(soErr);
        if (getsockopt(s, SOL_SOCKET, SO_ERROR, reinterpret_cast<char*>(&soErr), &len) != 0 || soErr != 0) {
            ok = false;
        }
    }
    closesocket(s);
    WSACleanup();
    return ok;
}

void OpenTrackerInBrowser() {
    ShellExecuteW(nullptr, L"open", kAppUrl, nullptr, nullptr, SW_SHOWNORMAL);
}

std::wstring GetExeDirectory() {
    wchar_t buf[MAX_PATH]{};
    DWORD len = GetModuleFileNameW(nullptr, buf, MAX_PATH);
    std::wstring path(buf, len);
    size_t pos = path.find_last_of(L"\\/");
    return (pos == std::wstring::npos) ? L"." : path.substr(0, pos);
}

bool StartBackendServer(const std::wstring& rootDir) {
    std::wstring serverScript = rootDir + L"\\server\\index.js";
    if (GetFileAttributesW(serverScript.c_str()) == INVALID_FILE_ATTRIBUTES) {
        MessageBoxW(
            nullptr,
            L"Could not find server\\index.js next to LootGoblinTracker.exe.\n"
            L"Keep LootGoblinTracker.exe in the root LootGoblinMod folder.",
            L"GTA VI (VODKA) Auto-Tracker",
            MB_OK | MB_ICONERROR);
        return false;
    }

    // Bind child process to a Job Object so it exits cleanly if launcher closes
    g_jobObject = CreateJobObjectW(nullptr, nullptr);
    if (g_jobObject) {
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION jeli{};
        jeli.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
        SetInformationJobObject(g_jobObject, JobObjectExtendedLimitInformation, &jeli, sizeof(jeli));
    }

    // Prefer bundled portable node.exe next to LootGoblinTracker.exe, fallback to system PATH node.exe
    std::wstring bundledNode = rootDir + L"\\node.exe";
    std::wstring nodeExe = (GetFileAttributesW(bundledNode.c_str()) != INVALID_FILE_ATTRIBUTES)
        ? (L"\"" + bundledNode + L"\"")
        : L"node.exe";

    // Pass --no-browser so the launcher opens the browser exactly once after readiness
    std::wstring cmd = nodeExe + L" \"" + serverScript + L"\" --no-browser";
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;

    PROCESS_INFORMATION pi{};
    BOOL created = CreateProcessW(
        nullptr,
        cmd.data(),
        nullptr,
        nullptr,
        FALSE,
        CREATE_NO_WINDOW,
        nullptr,
        rootDir.c_str(),
        &si,
        &pi);

    if (!created) {
        MessageBoxW(
            nullptr,
            L"Failed to start Node.js (node.exe).\n"
            L"Please install Node.js LTS from https://nodejs.org/ and double-click LootGoblinTracker.exe again.",
            L"GTA VI (VODKA) Auto-Tracker",
            MB_OK | MB_ICONERROR);
        return false;
    }

    if (g_jobObject) {
        AssignProcessToJobObject(g_jobObject, pi.hProcess);
    }
    CloseHandle(pi.hThread);
    g_serverProcess = pi.hProcess;
    return true;
}

void StopBackendServer() {
    if (g_jobObject) {
        CloseHandle(g_jobObject);
        g_jobObject = nullptr;
    }
    if (g_serverProcess) {
        TerminateProcess(g_serverProcess, 0);
        CloseHandle(g_serverProcess);
        g_serverProcess = nullptr;
    }
}

void ShowTrayMenu(HWND hwnd) {
    POINT pt{};
    GetCursorPos(&pt);
    HMENU menu = CreatePopupMenu();
    AppendMenuW(menu, MF_STRING, ID_TRAY_OPEN, L"Open GTA VI Map (Browser)");
    AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
    AppendMenuW(menu, MF_STRING, ID_TRAY_EXIT, L"Stop & Exit Tracker");
    SetForegroundWindow(hwnd);
    TrackPopupMenu(menu, TPM_BOTTOMALIGN | TPM_LEFTALIGN, pt.x, pt.y, 0, hwnd, nullptr);
    PostMessageW(hwnd, WM_NULL, 0, 0); // Win32 KB135788: dismiss tray menu cleanly on outside click
    DestroyMenu(menu);
}

LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    if (g_msgTaskbarCreated != 0 && msg == g_msgTaskbarCreated) {
        AddTrayIcon(hwnd); // Restore tray icon if explorer.exe restarts
        return 0;
    }
    switch (msg) {
        case WM_TRAYICON:
            if (lParam == WM_LBUTTONDBLCLK || lParam == WM_LBUTTONUP) {
                OpenTrackerInBrowser();
            } else if (lParam == WM_RBUTTONUP || lParam == WM_CONTEXTMENU) {
                ShowTrayMenu(hwnd);
            }
            return 0;
        case WM_COMMAND:
            if (LOWORD(wParam) == ID_TRAY_OPEN) {
                OpenTrackerInBrowser();
            } else if (LOWORD(wParam) == ID_TRAY_EXIT) {
                DestroyWindow(hwnd);
            }
            return 0;
        case WM_SYSCOMMAND: {
            const UINT cmd = static_cast<UINT>(wParam & 0xFFF0);
            if (cmd == SC_RESTORE || cmd == SC_MAXIMIZE) {
                OpenTrackerInBrowser();
                return 0;
            }
            return DefWindowProcW(hwnd, msg, wParam, lParam);
        }
        case WM_CLOSE:
            DestroyWindow(hwnd);
            return 0;
        case WM_DESTROY:
            Shell_NotifyIconW(NIM_DELETE, &g_nid);
            StopBackendServer();
            if (g_iconBig) {
                DestroyIcon(g_iconBig);
                g_iconBig = nullptr;
            }
            if (g_iconSmall) {
                DestroyIcon(g_iconSmall);
                g_iconSmall = nullptr;
            }
            PostQuitMessage(0);
            return 0;
        default:
            return DefWindowProcW(hwnd, msg, wParam, lParam);
    }
}

} // namespace

int WINAPI wWinMain(HINSTANCE hInstance, HINSTANCE, PWSTR, int) {
    HANDLE mutex = CreateMutexW(nullptr, TRUE, kMutexName);
    if (mutex && GetLastError() == ERROR_ALREADY_EXISTS) {
        // Already running: just open the browser tab and exit
        OpenTrackerInBrowser();
        CloseHandle(mutex);
        return 0;
    }

    if (IsServerListening(8080)) {
        OpenTrackerInBrowser();
        if (mutex) CloseHandle(mutex);
        return 0;
    }

    const std::wstring rootDir = GetExeDirectory();
    if (!StartBackendServer(rootDir)) {
        if (mutex) CloseHandle(mutex);
        return 1;
    }

    // Wait up to 6 seconds for HTTP server to accept connections (detect early crash immediately)
    bool serverReady = false;
    for (int i = 0; i < 30; ++i) {
        if (IsServerListening(8080)) {
            serverReady = true;
            break;
        }
        if (g_serverProcess && WaitForSingleObject(g_serverProcess, 0) == WAIT_OBJECT_0) {
            MessageBoxW(
                nullptr,
                L"Tracker backend exited unexpectedly on startup.\n"
                L"Check that port 8080 / 8765 / 8766 is free and Node.js dependencies are installed.",
                L"GTA VI (VODKA) Auto-Tracker",
                MB_OK | MB_ICONERROR);
            StopBackendServer();
            if (mutex) CloseHandle(mutex);
            return 1;
        }
        Sleep(200);
    }
    if (serverReady) {
        OpenTrackerInBrowser();
    }

    g_msgTaskbarCreated = RegisterWindowMessageW(L"TaskbarCreated");

    g_iconBig = static_cast<HICON>(LoadImageW(
        hInstance,
        MAKEINTRESOURCEW(IDI_APP_ICON),
        IMAGE_ICON,
        GetSystemMetrics(SM_CXICON),
        GetSystemMetrics(SM_CYICON),
        LR_DEFAULTCOLOR));
    g_iconSmall = static_cast<HICON>(LoadImageW(
        hInstance,
        MAKEINTRESOURCEW(IDI_APP_ICON),
        IMAGE_ICON,
        GetSystemMetrics(SM_CXSMICON),
        GetSystemMetrics(SM_CYSMICON),
        LR_DEFAULTCOLOR));

    const wchar_t kClassName[] = L"LootGoblinVodkaTrackerTrayWnd";
    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(WNDCLASSEXW);
    wc.lpfnWndProc = WndProc;
    wc.hInstance = hInstance;
    wc.hIcon = g_iconBig ? g_iconBig : LoadIconW(nullptr, IDI_APPLICATION);
    wc.hIconSm = g_iconSmall ? g_iconSmall : wc.hIcon;
    wc.lpszClassName = kClassName;
    RegisterClassExW(&wc);

    // Hidden tool window so the purple goblin icon lives ONLY in the system tray (not on taskbar or Alt+Tab)
    HWND hwnd = CreateWindowExW(
        WS_EX_TOOLWINDOW,
        kClassName,
        L"LootGoblin Tracker",
        WS_POPUP,
        0,
        0,
        0,
        0,
        nullptr,
        nullptr,
        hInstance,
        nullptr);

    if (g_iconBig) {
        SendMessageW(hwnd, WM_SETICON, ICON_BIG, reinterpret_cast<LPARAM>(g_iconBig));
    }
    if (g_iconSmall) {
        SendMessageW(hwnd, WM_SETICON, ICON_SMALL, reinterpret_cast<LPARAM>(g_iconSmall));
    }
    AddTrayIcon(hwnd);

    MSG msg{};
    bool running = true;
    while (running) {
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
            if (msg.message == WM_QUIT) {
                running = false;
                break;
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if (!running) break;

        DWORD handleCount = g_serverProcess ? 1 : 0;
        HANDLE waitHandles[1] = { g_serverProcess };
        DWORD waitRes = MsgWaitForMultipleObjects(handleCount, waitHandles, FALSE, INFINITE, QS_ALLINPUT);
        if (handleCount == 1 && waitRes == WAIT_OBJECT_0) {
            // Backend exited (e.g., code 42 during self-update or unexpected stop): clean up tray icon & exit
            DestroyWindow(hwnd);
        }
    }

    if (mutex) CloseHandle(mutex);
    return 0;
}
