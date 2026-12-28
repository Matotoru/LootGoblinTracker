static bool CanRenderMap(const lootgoblin_map::NativeMapSnapshot& snap){
    return snap.active&&!snap.openingAnim&&snap.vpW>1&&snap.vpH>1;
}
// This pointer belongs exclusively to the non-activating panel. Never alter
// Windows' ShowCursor counter or replace the game's cursor.
bool pointerOpen_=false,pointerInside_=false;
POINT pointerPos_{};
void ClearPointer(){pointerInside_=false;}
void MovePointer(HWND hwnd,LPARAM coords){
    if(!IsWindowVisible(hwnd))return;
    if(!pointerInside_){
        TRACKMOUSEEVENT track{sizeof(track),TME_LEAVE,hwnd,0};
        if(!TrackMouseEvent(&track))return;
    }
    const POINT pos{short(LOWORD(coords)),short(HIWORD(coords))};
    if(pointerInside_&&pos.x==pointerPos_.x&&pos.y==pointerPos_.y)return;
    pointerInside_=true;pointerPos_=pos;
    CURSORINFO ci{};ci.cbSize=sizeof(ci);
    if(!GetCursorInfo(&ci)||!(ci.flags&CURSOR_SHOWING))Wake();
}
void PaintPointer(Gdiplus::Graphics& g){
    if(!pointerInside_)return;
    CURSORINFO ci{};ci.cbSize=sizeof(ci);
    if(GetCursorInfo(&ci)&&(ci.flags&CURSOR_SHOWING))return;
    auto savedState=g.Save();
    g.ResetTransform();
    g.TranslateTransform(float(pointerPos_.x),float(pointerPos_.y));
    Gdiplus::PointF arrow[]={{0,0},{1,17},{6,13},{10,21},{14,19},{10,11},{17,11}};
    Gdiplus::SolidBrush fill(Gdiplus::Color(255,255,248,255));
    Gdiplus::Pen outline(Gdiplus::Color(255,38,19,45),1.6f);
    g.FillPolygon(&fill,arrow,7);
    g.DrawPolygon(&outline,arrow,7);
    g.Restore(savedState);
}
static std::wstring Label(const std::string& k,bool ru){
    static const std::unordered_map<std::string,std::wstring> labels={
#include "labels.inc"
    };
    if(ru && labels.count(k))return labels.at(k);
    std::wstring name=Utf8ToWide(k);
    std::replace(name.begin(),name.end(),L'-',L' ');
    if(!name.empty())name[0]=towupper(name[0]);
    return name;
}
void PaintLite(Gdiplus::Graphics& g,float s,bool open,int focus,std::vector<ButtonRect>& buttons){
    using namespace Gdiplus;
    std::unique_lock<std::mutex> guard(mu_);
    const auto st=state_;
    const auto pins=pinsSnapshot_;
    const auto totalFound=LogicalFound();
    const auto totalPins=LogicalTotal();
    const auto search=query;
    const int view=tab, category=detail, currentPage=page;
    const auto rows=VisibleSites();
    const int pages=(std::max)(1,(int(rows.size())+6)/7);
    listPage=(std::min)(listPage,pages-1);
    const int currentList=listPage;
    int slots[3];
    for(int i=0;i<3;i++)slots[i]=saved[i]?int(presets[i].size()):-1;
    guard.unlock();
    const bool ru=st.lang=="ru";
    g.SetSmoothingMode(SmoothingModeAntiAlias);
    g.SetTextRenderingHint(TextRenderingHintAntiAliasGridFit);
    g.SetInterpolationMode(InterpolationModeHighQualityBicubic);
    g.ScaleTransform(s,s);
    const Color white(255,248,244,251),pink(255,255,124,170),mint(255,97,236,205),
        muted(255,185,173,201),tile(255,46,37,59),dark(255,28,21,38),wine(255,89,44,74);
    FontFamily ff(L"Segoe UI");
    auto box=[&](float x,float y,float w,float h,Color c,float rad=7.f){
        SolidBrush b(c);std::unique_ptr<GraphicsPath> p(CreateRoundRectPath(x,y,w,h,rad));
        g.FillPath(&b,p.get());
    };
    auto text=[&](float x,float y,float w,float h,const std::wstring& label,float size,Color color,
                  bool bold=false,StringAlignment align=StringAlignmentNear){
        Font font(&ff,size,bold?FontStyleBold:FontStyleRegular,UnitPixel);
        SolidBrush brush(color);StringFormat fmt;
        fmt.SetAlignment(align);fmt.SetLineAlignment(StringAlignmentCenter);
        fmt.SetFormatFlags(StringFormatFlagsNoWrap);fmt.SetTrimming(StringTrimmingEllipsisCharacter);
        g.DrawString(label.c_str(),-1,&font,RectF(x,y,w,h),&fmt,&brush);
    };
    auto button=[&](int action,float x,float y,float w,float h,const std::wstring& label,bool on=false){
        bool cursor=int(buttons.size())==focus;
        buttons.push_back({RectF(x*s,y*s,w*s,h*s),action});
        if(cursor)box(x-1,y-1,w+2,h+2,white);
        box(x,y,w,h,on?wine:tile);
        text(x+2,y,w-4,h,label,13,on?pink:white,true,StringAlignmentCenter);
    };
    const float tx=open?360.f:0.f,ty=open?86.f:0.f;
    box(tx,ty,28,78,dark);
    text(tx,ty,28,78,open?L"‹":L"☰",18,pink,true,StringAlignmentCenter);
    if(!open)return;
    if(!sheet) sheet=std::make_unique<Bitmap>((rootDir_+L"dashboard\\overlay-atlas.png").c_str());
    box(-10,0,370,568,dark,15);
    box(16,16,4,22,pink,2);
    text(28,11,149,30,L"LOOTGOBLIN",19,white,true);
    box(166,16,46,22,wine);
    text(166,15,46,22,L"LITE",12,pink,true,StringAlignmentCenter);
    text(213,11,131,30,failed?(ru?L"Сбой записи":L"Save error"):
        ((ru?L"Точки  ":L"Pins  ")+std::to_wstring(totalFound)+L" / "+std::to_wstring(totalPins)),12,failed?pink:mint,true,StringAlignmentFar);
    button(70,16,52,108,31,ru?L"Категории":L"Categories",view==0);
    button(71,128,52,108,31,ru?L"Пресеты":L"Presets",view==1);
    button(72,240,52,104,31,ru?L"Вид":L"Display",view==2);
    auto toggle=[&](int action,float y,const wchar_t* name,bool enabled){
        button(action,16,y,328,34,L"");
        text(27,y,255,34,name,14,white);
        box(294,y+8,38,18,enabled?mint:Color(255,97,82,111),9);
        box(enabled?316.f:296.f,y+10,14,14,enabled?dark:white,7);
    };
    if(view==0 && category!=-1){
        button(41,16,94,46,26,L"‹");
        text(74,92,265,30,category==-2?search:Label(cats[category],ru),16,white,true);
        if(rows.empty())text(18,166,320,40,ru?L"Все точки скрыты":L"All pins hidden",15,muted);
        for(int i=0;i<7 && 7*currentList+i<int(rows.size());i++){
            int index=rows[7*currentList+i];
            const auto& p=(*pins)[index];
            float y=130.f+44*i;
            button(50000+index,16,y,211,40,L"");
            text(21,y,203,21,IsLinkedEncounter(p)?L"\u2194 "+EncounterDisplayName(p):p.nameW,13,white,true);
            const bool encounter=p.cat=="encounters";
            const Color amber(255,255,194,88);
            const auto rowLabel=encounter?EncounterStatusLabel(p.encounterStatus,ru):
                std::to_wstring(int(std::round(p.wx)))+L"   /   "+std::to_wstring(int(std::round(p.wy)));
            text(21,y+18,203,19,rowLabel+(IsLinkedEncounter(p)?L"  •  "+std::to_wstring(int(std::round(p.wx)))+
                L"/"+std::to_wstring(int(std::round(p.wy))):L""),12,
                encounter&&p.encounterStatus==1?amber:encounter&&p.encounterStatus==2?mint:muted);
            button(1000+index*2,234,y+2,61,32,L"GPS",st.hasWaypoint&&std::hypot(st.wpX-p.wx,st.wpY-p.wy)<.1);
            button(1001+index*2,301,y+2,43,32,encounter&&p.encounterStatus==1?L"…":p.found?L"✓":L"○",
                p.found||(encounter&&p.encounterStatus==1));
        }
        button(33,16,448,48,26,L"‹");button(34,296,448,48,26,L"›");
        text(66,448,228,26,std::to_wstring(currentList+1)+L"  /  "+std::to_wstring(pages),13,muted,true,StringAlignmentCenter);
    }else if(view==0){
        button(42,16,94,80,26,ru?L"Поиск":L"Search");
        text(102,92,83,28,std::to_wstring(st.activeCategories.size())+
             L" / "+std::to_wstring(cats.size()),13,muted,true);
        button(31,188,94,69,26,ru?L"Все":L"All");
        button(32,262,94,82,26,ru?L"Скрыть":L"None");
        std::unordered_map<std::string,OverlayProgressCounter> counts;
        for(auto& p:*pins)counts[p.cat].add(p);
        for(int i=0;i<pageSize;i++){
            int n=currentPage*pageSize+i;
            if(n>=int(cats.size()))break;
            const auto& key=cats[n];
            bool on=st.activeCategories.count(key)!=0;
            float y=130.f+35*i;
            button(100+n,16,y,288,32,L"");
            button(500+n,309,y,35,32,L"›");
            if(on)box(16,y+5,3,22,pink,1);
            if(atlas.count(sprites.at(key))){
                auto a=atlas.at(sprites.at(key));
                g.DrawImage(sheet.get(),RectF(25.f,y+3.f,26.f,26.f),a.normX,a.normY,cell,cell,UnitPixel);
            }
            text(56,y,152,32,Label(key,ru),14,on?white:muted,on);
            const auto& count=counts[key];
            text(205,y,67,32,std::to_wstring(count.found())+L"/"+std::to_wstring(count.total()),12,muted,false,StringAlignmentFar);
            box(280,y+8,16,16,on?pink:Color(255,99,82,114),4);
            if(on)text(280,y+7,16,17,L"✓",12,dark,true,StringAlignmentCenter);
        }
        button(33,16,448,48,26,L"‹");
        button(34,296,448,48,26,L"›");
        text(66,448,228,26,std::to_wstring(currentPage+1)+L"  /  "+std::to_wstring((cats.size()+pageSize-1)/pageSize),13,muted,true,StringAlignmentCenter);
    }else if(view==1){
        text(17,99,320,25,ru?L"БЫСТРЫЙ ВЫБОР":L"QUICK FILTERS",12,muted,true);
        button(35,16,132,161,36,ru?L"Коллекционки":L"Collectibles");
        button(36,183,132,161,36,ru?L"Для 100%":L"100% progress");
        text(17,187,328,25,ru?L"МОИ НАБОРЫ":L"MY PRESETS",12,muted,true);
        for(int i=0;i<3;i++){
            float y=219.f+79*i;
            text(17,y,320,22,(ru?L"Набор ":L"Slot ")+std::to_wstring(i+1)+L"    ·    "+
                (slots[i]>=0?(ru?L"Категории   ":L"Categories   ")+std::to_wstring(slots[i]):(ru?L"Пусто":L"Empty")),14,white,true);
            if(slots[i]>=0)button(50+i,16,y+27,161,32,ru?L"Применить":L"Apply",true);
            button(60+i,183,y+27,161,32,slots[i]>=0?(ru?L"Перезаписать":L"Overwrite"):(ru?L"Сохранить":L"Save"));
        }
    }else{
        toggle(26,100,ru?L"Значки на миникарте":L"Minimap icons",st.showMinimapIcons);
        toggle(14,140,ru?L"Галочки на карте":L"Checkmarks",st.showCheckmarks);
        toggle(15,180,ru?L"Группировать значки":L"Cluster pins",st.clusterEnabled);
        toggle(25,220,ru?L"Снизить нагрузку на GPU":L"Low GPU mode",st.lowGpuMode);
        text(17,264,310,25,ru?L"РАЗМЕР ЗНАЧКОВ":L"ICON SIZE",12,muted,true);
        button(18,16,292,106,32,L"80%",st.pinSize<.9);
        button(19,127,292,106,32,L"100%",st.pinSize==1);
        button(20,238,292,106,32,L"130%",st.pinSize>1.1);
        text(17,334,310,25,ru?L"СИНХРОНИЗАЦИЯ КАМЕРЫ":L"CAMERA SYNC",12,muted,true);
        button(22,16,362,85,32,L"−5 ms");
        button(21,106,362,148,32,st.syncDelayMs<0?L"Auto":std::to_wstring(st.syncDelayMs)+L" ms",st.syncDelayMs<0);
        button(23,259,362,85,32,L"+5 ms");
        button(39,16,411,328,36,ru?L"Язык   ·   Русский":L"Language   ·   English");
    }
    button(13,16,483,160,34,ru?L"Скрыть найденное":L"Hide found",st.hideFound);
    button(kPausePinsAction,184,483,160,34,PausePinsLabel(ru,st.pausePins.hidden),st.pausePins.hidden);
    if(st.hasWaypoint)button(40,16,525,328,30,ru?L"Убрать GPS":L"Clear GPS",true);
    else {
        const bool sonyHint=sonyPadHint_.load();
        const auto keys=[sonyHint](int key,const wchar_t* xbox,const wchar_t* sony){
            std::wstring name=NativeKeyLabel(key);
            if(!name.empty())name+=L"/";
            return name+(sonyHint?sony:xbox);
        };
        text(16,516,328,45,keys(st.gpsKey,L"RT+Y",L"R2+\u25b3")+L" GPS     "+
             keys(st.markKey,L"Y",L"\u25b3")+(ru?L" Отметка     ":L" Mark     ")+
             keys(st.menuKey,L"Hold Y",ru?L"Удерж. \u25b3":L"Hold \u25b3")+(ru?L" Меню":L" Menu"),
             12,muted,true,StringAlignmentCenter);
    }
}
