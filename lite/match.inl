static bool ReservedPhone(const std::string& id){
    static const Keys ids={
#include "phone_reservations.inc"
    };
    return ids.count(id)!=0;
}
struct Verified{std::string id;uint64_t model;double x,y,z;};
std::vector<Verified> verified;
std::unordered_set<unsigned> stashModels;
std::unordered_map<std::string,std::unordered_set<unsigned>> guarded;
Keys strictIds;
using NegativeSites = std::vector<std::array<double,3>>;
// Same search radii and ambiguity vetoes as server/live_action_matcher.js.
std::string Match(const Keys& catsAllowed,double x,double y,double z,unsigned model,
                  const std::string& action,double radius,const std::string& required="",
                  const NegativeSites& negatives={})const{
    const bool scan=action=="object_looted"||action=="object_already_looted";
    const bool savedObject=action=="saved_container";
    if(!scan&&!savedObject)return {};
    if(scan&&!model)return {}; // unknown live object identity is never completion
    if(!std::isfinite(x)||!std::isfinite(y))return {};
    radius=savedObject?1:action=="object_already_looted"?4:std::isfinite(radius)?std::clamp(radius,4.,25.):12;
    const double margin=scan?.5:0;
    double best=1e9,second=1e9;
    const Rule* hit=nullptr;
    unsigned expected=0;
    std::array<double,3> chosen{};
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
        double distance=std::hypot(dx,dy,dz);
        if(distance>radius+margin)continue;
        if(distance<best){
            second=best;hit=&r;best=distance;expected=object;
            chosen={x+dx,y+dy,r.verified?z+dz:0};
        }
        else if(distance<second)second=distance;
    }
    if(!hit||best>radius||second-best<margin||(best>4&&second<=radius&&best*1.5>second))return {};
    // Reviewed phonebox source ID: position is not a collected/opened flag.
    // Keep the candidate to veto nearby unrelated evidence rather than redirect.
    if(hit->cat=="yellow-loot-boxes"&&ReservedPhone(hit->id))return {};
    // A reviewed placement requires close XYZ, never another floor/box.
    // Do not redirect a rejected reviewed hit to an unmeasured neighbour.
    if(hit->verified&&(!std::isfinite(z)||best>1))return {};
    // Same-model negatives can veto a hit, never redirect it to another site.
    if(scan)for(const auto& p:negatives)
        if(std::hypot(chosen[0]-p[0],chosen[1]-p[1],hit->verified?chosen[2]-p[2]:0)<=best+margin)return {};
    if(!hit->verified){
        const double overlap=scan?best+margin:radius;
        for(const auto& r:rules)if(r.verified&&r.cat==hit->cat&&
            std::hypot(r.x-x,r.y-y)<=overlap)return {};
    }
    if(scan){
        const bool family=(model==0xc0323ac3u&&hit->cat=="yellow-loot-boxes")||
                          (model==0x75b22870u&&hit->cat=="scoops");
        if(!family&&!(hit->verified&&std::isfinite(z)&&best<=1&&model==expected))return {};
    }
    if(hit->cat=="hidden-packages" && !savedObject &&
       (!scan || !hit->verified || !expected || expected!=model || !std::isfinite(z) || best>1))return {};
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
        if(action!="object_looted"&&action!="object_already_looted")return {};
        if(std::isfinite(model)&&(model<0||model>UINT32_MAX||floor(model)!=model))return {};
        const unsigned m=std::isfinite(model)?unsigned(model):0;
        if(!m)return {}; // including legacy no-subcats scans
        Keys categories;
        auto event=JsonObject::Parse(winrt::to_hstring(msg));
        NegativeSites negatives;
        if(event.HasKey(L"not_looted")){
            auto evidence=event.GetNamedArray(L"not_looted");
            if(!event.HasKey(L"subcats")||evidence.Size()>8)return {};
            for(const auto& raw:evidence){
                auto p=raw.GetArray();
                if(p.Size()!=3)return {};
                std::array<double,3> xyz{p.GetNumberAt(0),p.GetNumberAt(1),p.GetNumberAt(2)};
                for(double v:xyz)if(!std::isfinite(v))return {};
                negatives.push_back(xyz);
            }
        }
        if(!event.HasKey(L"subcats")){
            // Legacy object scans require a unique known object at its verified XYZ.
            if(action!="object_looted"&&action!="object_already_looted")return {};
            Keys ids;
            for(auto& site:sites)if(m==site.model&&std::hypot(site.x-x,site.y-y,site.z-z)<=1)ids.insert(site.id);
            return ids.size()==1&&!ReservedPhone(*ids.begin())?*ids.begin():"";
        }
        for(const auto& raw:event.GetNamedArray(L"subcats")){
            auto s=winrt::to_string(raw.GetString());
            if(s=="encounters"||s=="random_event"||s=="random-events"||s=="random_events")return {};
            categories.insert(s);
        }
        return Match(categories,x,y,z,m,action,radius,{},negatives);
    }catch(...){return {};}
}
