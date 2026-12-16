#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <iphlpapi.h>
#include <vector>
#include <windows.h>
#include <shellapi.h>
#include <shlwapi.h>
#pragma comment(lib, "shlwapi.lib")
#include <string>
#include "resource.h"

#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "iphlpapi.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "user32.lib")

namespace {

constexpr UINT WM_TRAYICON = WM_APP + 1;
constexpr UINT ID_TRAY_OPEN = 1001;
constexpr UINT ID_TRAY_EXIT = 1002;
constexpr UINT ID_TRAY_BROWSER = 1003;
constexpr wchar_t kTrayClass[] = L"LootGoblinVodkaTrackerTrayWnd";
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

// Only open a listener owned by the Node process we started. Steam and other
// applications can already be listening on the default port.
unsigned short DashboardPort() {
    if (!g_serverProcess || WaitForSingleObject(g_serverProcess, 0) != WAIT_TIMEOUT) return 0;
    const DWORD pid = GetProcessId(g_serverProcess);
    wchar_t http[16]{}, ws[16]{};
    const DWORD httpLength = GetEnvironmentVariableW(L"HTTP_PORT", http, 16);
    const DWORD wsLength = GetEnvironmentVariableW(L"WS_PORT", ws, 16);
    if (httpLength >= 16 || wsLength >= 16) return 0;
    const int httpPort = httpLength ? _wtoi(http) : -1;
    const int wsPort = wsLength ? _wtoi(ws) : 8765;
    DWORD size = 0;
    if (GetExtendedTcpTable(nullptr, &size, FALSE, AF_INET, TCP_TABLE_OWNER_PID_LISTENER, 0)
        != ERROR_INSUFFICIENT_BUFFER) return 0;
    std::vector<BYTE> bytes(size);
    if (GetExtendedTcpTable(bytes.data(), &size, FALSE, AF_INET, TCP_TABLE_OWNER_PID_LISTENER, 0)
        != NO_ERROR) return 0;
    const auto* table = reinterpret_cast<const MIB_TCPTABLE_OWNER_PID*>(bytes.data());
    for (DWORD i = 0; i < table->dwNumEntries; ++i) {
        const auto& row = table->table[i];
        if (row.dwOwningPid != pid) continue;
        const auto port = ntohs(static_cast<unsigned short>(row.dwLocalPort));
        if (port == wsPort) continue;
        if (httpPort == 0 || httpPort == port || (httpPort == -1 && port >= 8080 && port <= 8089))
            return port;
    }
    return 0;
}

// Reuse the registered browser profile and the exact dashboard origin so
// IndexedDB and per-profile filters remain available in the app window.
bool OpenAppWindow(const std::wstring& url) {
    wchar_t exe[MAX_PATH]{};
    DWORD length = ARRAYSIZE(exe);
    if (AssocQueryStringW(ASSOCF_IS_PROTOCOL, ASSOCSTR_EXECUTABLE, L"http", L"open",
                          exe, &length) != S_OK) return false;
    const auto name = PathFindFileNameW(exe);
    if (_wcsicmp(name, L"msedge.exe") && _wcsicmp(name, L"chrome.exe") &&
        _wcsicmp(name, L"brave.exe") && _wcsicmp(name, L"vivaldi.exe")) return false;
    const auto args = L"--app=" + url;
    return reinterpret_cast<INT_PTR>(ShellExecuteW(nullptr, L"open", exe, args.c_str(),
                                                  nullptr, SW_SHOWNORMAL)) > 32;
}

void OpenTrackerInBrowser(bool regularTab = false) {
    const auto port = DashboardPort();
    if (!port) return;
    const auto url = L"http://127.0.0.1:" + std::to_wstring(port) + L"/";
    if (!regularTab && OpenAppWindow(url)) return;
    ShellExecuteW(nullptr, L"open", url.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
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
    AppendMenuW(menu, MF_STRING, ID_TRAY_OPEN, L"Open LootGoblin Tracker");
    AppendMenuW(menu, MF_STRING, ID_TRAY_BROWSER, L"Open in browser");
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
            } else if (LOWORD(wParam) == ID_TRAY_BROWSER) {
                OpenTrackerInBrowser(true);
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
        // The existing tray instance knows which child process owns the dashboard.
        if (HWND tray = FindWindowW(kTrayClass, nullptr)) PostMessageW(tray, WM_COMMAND, ID_TRAY_OPEN, 0);
        CloseHandle(mutex);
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
        if (DashboardPort()) {
            serverReady = true;
            break;
        }
        if (g_serverProcess && WaitForSingleObject(g_serverProcess, 0) == WAIT_OBJECT_0) {
            MessageBoxW(
                nullptr,
                L"Tracker backend exited unexpectedly on startup.\n"
                L"Check ports 8080-8089, 8765 and 8766, and verify the Node.js installation.",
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
    } else {
        MessageBoxW(nullptr, L"The dashboard is taking longer than expected. Try Open from the tray icon.",
                    L"LootGoblin Tracker", MB_OK | MB_ICONWARNING);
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

    const auto kClassName = kTrayClass;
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
