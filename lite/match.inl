struct Verified{std::string id;uint64_t model;double x,y,z;};
std::vector<Verified> verified;
std::unordered_set<unsigned> stashModels;
std::unordered_map<std::string,std::unordered_set<unsigned>> guarded;
Keys strictIds;
// Same search radii and ambiguity vetoes as server/live_action_matcher.js.
std::string Match(const Keys& catsAllowed,double x,double y,double z,unsigned model,
                  const std::string& action,double radius,const std::string& required="")const{
    const bool scan=action=="object_looted"||action=="object_already_looted";
    const bool savedObject=action=="saved_container";
    if(!std::isfinite(x)||!std::isfinite(y))return {};
    radius=savedObject?1:action=="object_already_looted"?4:std::isfinite(radius)?std::clamp(radius,4.,25.):12;
    const double margin=scan?.5:0;
    double best=1e9,second=1e9;
    const Rule* hit=nullptr;
    unsigned expected=0;
    for(const auto& r:rules){
        if(!catsAllowed.count(r.cat))continue;
        double dx=r.x-x,dy=r.y-y;
        double dz=(scan||savedObject)&&r.verified&&std::isfinite(z)?r.z-z:0;
        unsigned object=r.model;
        if(r.verified&&(scan||savedObject)&&std::isfinite(z)){
            for(const auto& site:sites){
                if(site.id!=r.id||(scan?site.model!=model:required!=site.id))continue;
                if(std::hypot(site.x-x,site.y-y,site.z-z)>1)continue;
                dx=site.x-x;dy=site.y-y;dz=site.z-z;object=site.model;break;
            }
        }
        if(std::abs(dx)>radius+margin||std::abs(dy)>radius+margin||std::abs(dz)>4)continue;
        double distance=std::hypot(dx,dy,scan?dz:0.);
        if(distance>radius+margin)continue;
        if(distance<best){second=best;hit=&r;best=distance;expected=object;}
        else if(distance<second)second=distance;
    }
    if(!hit||best>radius||second-best<margin||(best>4&&second<=radius&&best*1.5>second))return {};
    if(savedObject&&(second<1e9||((hit->needsId||!required.empty())&&hit->id!=required)))return {};
    if(scan||savedObject){
        if(hit->id=="scoop-port-center"&&hit->verified&&(!std::isfinite(z)||std::abs(z-hit->z)>1))return {};
        if(model&&expected&&model!=expected)return {};
    }
    if(scan){
        const bool stash=stashModels.count(model)!=0;
        if(stash&&hit->cat!="hidden-packages")return {};
        if(guarded.count(hit->id)){
            if(stash&&!guarded.at(hit->id).count(model))return {};
            if(strictIds.count(hit->id)){
                if(!stash||action=="object_already_looted"||!std::isfinite(z)||best>12)return {};
                for(auto& r:rules)if(r.cat==hit->cat&&r.id!=hit->id&&std::hypot(r.x-x,r.y-y)<=24)return {};
            }
        }
    }
    return hit->id;
}
std::string Pickup(const std::string& msg,double x,double y,double z,double model,double radius){
    using namespace liteio;
    try{
        const auto action=JsonExtractString(msg,"action");
        if(action!="object_looted"&&action!="object_already_looted"&&action!="bottle_stat"&&
            action!="loot_entity"&&action!="category_counter")return {};
        if(std::isfinite(model)&&(model<0||model>UINT32_MAX||floor(model)!=model))return {};
        const unsigned m=std::isfinite(model)?unsigned(model):0;
        Keys categories;
        auto event=JsonObject::Parse(winrt::to_hstring(msg));
        if(!event.HasKey(L"subcats")){
            // Legacy object scans require a unique known object at its verified XYZ.
            if(action!="object_looted"&&action!="object_already_looted")return {};
            Keys ids;
            for(auto& site:sites)if(m==site.model&&std::hypot(site.x-x,site.y-y,site.z-z)<=1)ids.insert(site.id);
            return ids.size()==1?*ids.begin():"";
        }
        for(const auto& raw:event.GetNamedArray(L"subcats")){
            auto s=winrt::to_string(raw.GetString());
            if(s=="encounters"||s=="random_event"||s=="random-events"||s=="random_events")return {};
            categories.insert(s);
        }
        return Match(categories,x,y,z,m,action,radius);
    }catch(...){return {};}
}
