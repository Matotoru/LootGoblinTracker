#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <windows.h>
#include <shellapi.h>

#include <shlwapi.h>
#include <fstream>
#include <sstream>
#include <filesystem>
#include <string>
#include <vector>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Data.Json.h>
#include <commdlg.h>
#include <unordered_set>
#include <charconv>
#include <array>
#include <bit>
#include <bcrypt.h>
#include <shlobj.h>
#include "import.h"
#include "resource.h"
#include "native_lite.h"

namespace {
lootgoblin_overlay::NativeOverlayHost overlay;
NOTIFYICONDATAW icon{};
constexpr UINT Tray=WM_APP+60;
struct Input{bool keys,ru;std::wstring value;};
INT_PTR CALLBACK Prompt(HWND w,UINT m,WPARAM wp,LPARAM lp){
    if(m==WM_INITDIALOG){
        auto& p=*reinterpret_cast<Input*>(lp);
        SetWindowLongPtrW(w,GWLP_USERDATA,lp);
        SetDlgItemTextW(w,301,p.keys?
            (p.ru?L"GPS / отметка / меню. Три клавиши через пробел (A–Z, F1–F12)":L"GPS / mark / menu. Three keys separated by spaces (A–Z, F1–F12)"):
            (p.ru?L"Поиск по названию во всех категориях":L"Find a location across all categories"));
        SetDlgItemTextW(w,302,p.value.c_str());
        SetDlgItemTextW(w,IDCANCEL,p.ru?L"Отмена":L"Cancel");
        SendDlgItemMessageW(w,302,EM_SETLIMITTEXT,100,0);
        SetWindowPos(w,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE);
        return TRUE;
    }
    if(m==WM_COMMAND && (LOWORD(wp)==IDOK||LOWORD(wp)==IDCANCEL)){
        wchar_t value[101]{};GetDlgItemTextW(w,302,value,101);
        reinterpret_cast<Input*>(GetWindowLongPtrW(w,GWLP_USERDATA))->value=value;
        EndDialog(w,LOWORD(wp));return TRUE;
    }
    return FALSE;
}
void Edit(bool keys){
    Input input{keys,overlay.IsRussian(),keys?overlay.KeysText():L""};
    if(DialogBoxParamW(GetModuleHandleW(nullptr),MAKEINTRESOURCEW(222),nullptr,Prompt,LPARAM(&input))!=IDOK)return;
    if(!keys)overlay.Query(input.value);
    else if(!overlay.Configure(input.value))MessageBoxW(nullptr,input.ru?L"Укажите три разные клавиши. Проверьте доступ к профилю.":L"Use three different keys and a writable profile.",L"Lite",MB_ICONWARNING);
}
bool readerReady=false;
void PickProfile(){
    wchar_t file[32768]{};
    OPENFILENAMEW dialog{};dialog.lStructSize=sizeof(dialog);
    dialog.lpstrTitle=overlay.IsRussian()?L"Локальный профиль чтения Save Garage":L"Local Save Garage reader profile";
    dialog.lpstrFilter=L"Save Garage (JSON)\0*.json\0";
    dialog.lpstrFile=file;dialog.nMaxFile=32768;
    dialog.Flags=OFN_FILEMUSTEXIST|OFN_NOCHANGEDIR|OFN_PATHMUSTEXIST|OFN_DONTADDTORECENT;
    if(!GetOpenFileNameW(&dialog))return;
    if(!liteio::StoryReader{}.select(file)){
        MessageBoxW(nullptr,overlay.IsRussian()?L"Не удалось подключить профиль. Проверьте файл JSON на локальном диске.":L"Could not connect profile. Check the JSON file on your local drive.",L"LootGoblin Lite",MB_ICONWARNING);
        return;
    }
    readerReady=true;
    MessageBoxW(nullptr,overlay.IsRussian()?L"Профиль подключён. Выберите папку сохранений в меню Lite.":L"Reader connected. Choose a save folder from the Lite menu.",L"LootGoblin Lite",MB_OK);
}
void CheckReader(){
    readerReady=liteio::StoryReader{}.available();
    if(readerReady)return;
    icon.uFlags=NIF_INFO;
    icon.dwInfoFlags=NIIF_INFO;
    wcscpy_s(icon.szInfoTitle,L"LootGoblin Lite");
    wcscpy_s(icon.szInfo,overlay.IsRussian()?L"Карта работает. Для чтения зашифрованных сохранений выберите профиль Save Garage в меню Lite.":L"Map is available. To read encrypted saves, select your Save Garage profile in the Lite menu.");
    Shell_NotifyIconW(NIM_MODIFY,&icon);
}
void PickFolder(){
    winrt::com_ptr<IFileOpenDialog> dialog;
    if(FAILED(CoCreateInstance(CLSID_FileOpenDialog,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(dialog.put()))))return;
    if(FAILED(dialog->SetOptions(FOS_PICKFOLDERS|FOS_FORCEFILESYSTEM|FOS_PATHMUSTEXIST|FOS_NOCHANGEDIR)))return;
    dialog->SetTitle(overlay.IsRussian()?L"Папка сохранений — data\\7952987A или SARC…":L"Save directory — data\\7952987A or SARC…");
    if(FAILED(dialog->Show(nullptr)))return;
    winrt::com_ptr<IShellItem> chosen;
    PWSTR path=nullptr;
    if(SUCCEEDED(dialog->GetResult(chosen.put()))&&SUCCEEDED(chosen->GetDisplayName(SIGDN_FILESYSPATH,&path))){
        std::wstring folder(path);CoTaskMemFree(path);
        overlay.ImportFile(folder);
    }
}
void PickSave(){
    wchar_t file[32768]{};
    OPENFILENAMEW dialog{};dialog.lStructSize=sizeof(dialog);
    dialog.lpstrFilter=L"JSAV / JSON / ASAV / SAV\0*.jsav;*.json;*.asav;*.sav\0All files\0*.*\0";
    dialog.lpstrFile=file;dialog.nMaxFile=32768;
    dialog.Flags=OFN_FILEMUSTEXIST|OFN_NOCHANGEDIR|OFN_PATHMUSTEXIST;
    if(GetOpenFileNameW(&dialog))overlay.ImportFile(file);
}
LRESULT CALLBACK Window(HWND hwnd,UINT m,WPARAM wp,LPARAM lp){
    switch(m){
        case lootgoblin_overlay::WM_OVERLAY_WAKE: overlay.OnWakeMessage();return 0;
        case WM_TIMER:overlay.OnTimerTick();return 0;
        case WM_APP+61:
            if(wp==42)Edit(false);
            else if(wp>=50000)overlay.ShowNote(wp-50000);
            return 0;
        case Tray:
            if(lp==WM_RBUTTONUP || lp==WM_LBUTTONUP){
                HMENU menu=CreatePopupMenu();
                const auto status=overlay.PositionStatus();
                AppendMenuW(menu,MF_DISABLED,0,status.empty()?(overlay.IsRussian()?L"LootGoblin Lite  •  Оверлей":L"LootGoblin Lite  •  Overlay"):status.c_str());
                AppendMenuW(menu,MF_STRING,1,overlay.IsRussian()?L"Управление":L"Controls");
                AppendMenuW(menu,MF_STRING,7,readerReady?
                    (overlay.IsRussian()?L"Save Garage · подключён…":L"Save Garage · connected…"):
                    (overlay.IsRussian()?L"Подключить Save Garage…":L"Connect Save Garage…"));
                AppendMenuW(menu,MF_STRING,6,overlay.IsRussian()?L"Папка сохранений…":L"Save folder…");
                AppendMenuW(menu,MF_STRING,3,overlay.IsRussian()?L"Импорт сохранения…":L"Import save…");
                if(overlay.Watching()){
                    if(overlay.WatchError())AppendMenuW(menu,MF_DISABLED,0,overlay.IsRussian()?L"Слот недоступен. Повторяю…":L"Save unavailable. Retrying…");
                    AppendMenuW(menu,MF_STRING,5,overlay.IsRussian()?L"Остановить синхронизацию":L"Stop watching save");
                }
                AppendMenuW(menu,MF_STRING,8,overlay.LegacyHoopTitle());
                AppendMenuW(menu,MF_STRING,4,overlay.IsRussian()?L"Клавиши…":L"Key bindings…");
                AppendMenuW(menu,MF_STRING,2,overlay.IsRussian()?L"Закрыть":L"Exit");
                POINT pt{};GetCursorPos(&pt);SetForegroundWindow(hwnd);
                int command=TrackPopupMenu(menu,TPM_RETURNCMD|TPM_RIGHTBUTTON,pt.x,pt.y,0,hwnd,nullptr);
                DestroyMenu(menu);
                if(command==2)PostMessageW(hwnd,WM_CLOSE,0,0);
                if(command==7)PickProfile();
                if(command==6)PickFolder();
                if(command==3)PickSave();
                if(command==4)Edit(true);
                if(command==8)overlay.ReviewLegacyHoops();
                if(command==5){overlay.StopWatch();overlay.RememberWatch(L"");}
                if(command==1){
                    if(!status.empty()){
                        MessageBoxW(nullptr,overlay.IsRussian()?
                            L"Адаптер передаёт только координаты. GPS, оверлей и автоматические отметки при подборе недоступны.":
                            L"This adapter only sends coordinates. GPS, the overlay and live pickup tracking are unavailable.",
                            L"LootGoblin Lite",MB_OK);
                        return 0;
                    }
                    auto help=overlay.KeysText()+(overlay.IsRussian()?
                        std::wstring(L" — GPS / отметка / меню\nRT + Y / Y / удерживать Y\nНажмите название точки для описания."):
                        std::wstring(L" — GPS / mark / menu\nRT + Y / Y / hold Y\nSelect a location name for details."));
                    MessageBoxW(nullptr,help.c_str(),L"LootGoblin Lite",MB_OK);
                }
            }
            return 0;
        case WM_DESTROY:PostQuitMessage(0);return 0;
    }
    return DefWindowProcW(hwnd,m,wp,lp);
}
}
int WINAPI wWinMain(HINSTANCE instance,HINSTANCE,PWSTR args,int){
    winrt::init_apartment(winrt::apartment_type::single_threaded);
    (void)instance;(void)args;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    wchar_t file[32768]{};
    GetModuleFileNameW(nullptr,file,32768);
    const auto root=std::filesystem::path(file).parent_path().wstring()+L"\\";
    WSADATA wsa{};
    if(WSAStartup(MAKEWORD(2,2),&wsa))return 1;
#ifdef LITE_TEST
    Gdiplus::GdiplusStartupInput gsi{};
    ULONG_PTR token{};
    if(Gdiplus::GdiplusStartup(&token,&gsi,nullptr)!=Gdiplus::Ok)return 50;
    int result=0;
    {
        lootgoblin_overlay::NativeOverlayHost host;
        std::wstring scratch=std::filesystem::current_path().wstring()+L"\\test-"+std::to_wstring(GetTickCount64());
        result=host.SelfTest(std::filesystem::path(root+L"..\\LootGoblinLite").lexically_normal().wstring()+L"\\",scratch);
        if(!result&&!GetEnvironmentVariableW(L"LITE_COMPARE_FILE",nullptr,0))result=host.Preview();
        DeleteFileW(scratch.c_str());
    }
    Gdiplus::GdiplusShutdown(token);
    WSACleanup();
    return result;
#else
    (void)args;
    HANDLE guard=CreateMutexW(nullptr,FALSE,L"Local\\LootGoblinLiteNative");
    if(!guard || GetLastError()==ERROR_ALREADY_EXISTS)return 2;
    WNDCLASSW wc{};wc.hInstance=instance;wc.lpfnWndProc=Window;wc.lpszClassName=L"LGT_LiteHost";
    RegisterClassW(&wc);
    HWND hwnd=CreateWindowW(wc.lpszClassName,L"LootGoblin Lite",0,0,0,0,0,HWND_MESSAGE,nullptr,instance,nullptr);
    if(!hwnd||!overlay.Start(instance,hwnd,root)){
        MessageBoxW(nullptr,L"Проверьте файлы Lite и закройте Full. Для плагина нужен свободный UDP 8766.\nCheck the Lite files and close Full. The plugin needs UDP port 8766.",L"LootGoblin Lite",MB_ICONERROR);
        return 3;
    }
    icon.cbSize=sizeof(icon);icon.hWnd=hwnd;icon.uID=1;icon.uCallbackMessage=Tray;
    icon.uFlags=NIF_ICON|NIF_MESSAGE|NIF_TIP;
    icon.hIcon=LoadIconW(instance,MAKEINTRESOURCEW(IDI_APP_ICON));
    wcscpy_s(icon.szTip,L"LootGoblin Lite");
    if(!Shell_NotifyIconW(NIM_ADD,&icon)){overlay.Stop();return 4;}
    CheckReader();
    overlay.ResumeWatch();
    MSG msg{};
    while(GetMessageW(&msg,nullptr,0,0)>0){TranslateMessage(&msg);DispatchMessageW(&msg);}
    Shell_NotifyIconW(NIM_DELETE,&icon);
    overlay.Stop();
    CloseHandle(guard);
    WSACleanup();
    return 0;
#endif
}
