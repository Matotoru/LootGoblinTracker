#include "overlay_fetch_gate.h"
#include "overlay_json.h"
#include <cassert>
#include <cstdio>
using lootgoblin_overlay::PinFetchGate;
int main() {
    PinFetchGate gate;
    // A GET captures profile A. Another profile change requests B while the
    // old GET is outstanding. A's response must never replace B or lose retry.
    assert(gate.request());
    assert(!gate.request());
    auto result=gate.finish(true,true);
    assert(!result.publish && result.retry);
    // An SSE delta during B's GET invalidates it even if no explicit refresh.
    gate.invalidate();
    auto old=gate.finish(true,true);
    assert(!old.publish && old.retry);
    auto newest=gate.finish(true,true);
    assert(newest.publish && !newest.retry);
    // Failure without a newer event stops, without overwriting prior state.
    assert(gate.request());
    auto fail=gate.finish(true,false);
    assert(!fail.publish && !fail.retry);
    // Failure with a newer request still honors the queued retry.
    assert(gate.request());
    assert(!gate.request());
    auto failedOld=gate.finish(true,false);
    assert(!failedOld.publish && failedOld.retry);
    auto recovered=gate.finish(true,true);
    assert(recovered.publish&&!recovered.retry);
    // Invalidation while idle cannot lock the gate; stop discards queued retry.
    gate.invalidate();
    assert(gate.request());
    assert(!gate.request());
    auto stopped=gate.finish(false,true);
    assert(!stopped.publish&&!stopped.retry);
    assert(gate.request());
    assert(gate.finish(true,true).publish);
    std::vector<lootgoblin_overlay::OverlayPin> pins;
    const auto parse=[&](const std::string& payload){
        return lootgoblin_overlay::ParseFullPinsSnapshot(payload,pins);
    };
    // Previously ParsePinsJson would retain one valid prefix pin in each
    // malformed response; the Full endpoint wrapper rejects the entire body.
    assert(!parse(R"({"ok":true,"count":2,"pins":[{"id":"a","wx":1,"wy":2})"));
    assert(!parse(R"({"ok":true,"count":2,"pins":[{"id":"a","wx":1,"wy":2}]})"));
    assert(!parse(R"({"ok":true,"count":1,"pins":[{"id":"a","wx":1,"wy":2}] )"));
    assert(!parse(R"({"ok":false,"count":1,"pins":[{"id":"a","wx":1,"wy":2}]})"));
    assert(!parse(R"({"ok":true,"count":0,"pins":[]})"));
    assert(parse(R"({"ok":true,"count":2,"pins":[{"id":"a","wx":1,"wy":2,"f":1},{"id":"b","wx":3,"wy":4,"f":0}]})"));
    assert(pins.size()==2 && pins[0].id=="a" && pins[0].found && !pins[1].found);
    using namespace lootgoblin_overlay;
    OverlayPinScope scope;
    assert(ParseFullPinsSnapshot(R"({"ok":true,"count":3,"profile":"demo","slot":"save-1","gameSync":true,"scopeVersion":"v1","pins":[{"id":"a","c":"encounters","encounterStatus":0,"f":0},{"id":"b","c":"encounters","encounterStatus":1,"f":0},{"id":"c","c":"encounters","encounterStatus":2,"f":1}]})",pins,&scope));
    assert(scope.valid && scope.profile=="demo" && scope.slot=="save-1" && !scope.slotIsNull && scope.gameSync && scope.scopeVersion=="v1");
    assert(pins.size()==3 && pins[0].encounterStatus==0 && !pins[0].found);
    assert(pins[1].encounterStatus==1 && !pins[1].found && EncounterStarted(pins[1]));
    assert(pins[2].encounterStatus==2 && pins[2].found && !EncounterStarted(pins[2]));
    assert(NextEncounterStatus(pins[0])==1 && NextEncounterStatus(pins[1])==2 && NextEncounterStatus(pins[2])==0);
    OverlayState state;
    state.preset="all";state.hideFound=true;
    assert(MatchesOverlayFilters(pins[0],state)&&MatchesOverlayFilters(pins[1],state)&&!MatchesOverlayFilters(pins[2],state));
    assert(EncounterStatusLabel(0,false)==L"\u25cb Not found");
    assert(EncounterStatusLabel(1,false)==L"\u25d0 Found / started");
    assert(EncounterStatusLabel(2,true)==L"\u2713 Завершено");
    const auto post=EncounterToggleJson(pins[1],scope,2);
    assert(post==R"({"id":"b","encounterStatus":2,"found":true,"profile":"demo","slot":"save-1","gameSync":true,"scopeVersion":"v1"})");
    assert(!SetEncounterStatus(pins[0],3) && pins[0].encounterStatus==0);
    assert(!SetEncounterStatus(pins[0],-1) && pins[0].encounterStatus==0);
    assert(SetEncounterStatus(pins[0],2)&&pins[0].found);
    assert(SetEncounterStatus(pins[0],1)&&!pins[0].found);
    assert(SetEncounterStatus(pins[0],0)&&!pins[0].found);
    assert(ParseFullPinsSnapshot(R"({"ok":true,"count":1,"profile":"demo","slot":null,"gameSync":false,"scopeVersion":"v2","pins":[{"id":"a","c":"encounters","encounterStatus":1,"f":0}]})",pins,&scope));
    assert(EncounterToggleJson(pins[0],scope,2)==R"({"id":"a","encounterStatus":2,"found":true,"profile":"demo","slot":null,"gameSync":false,"scopeVersion":"v2"})");
    assert(!ParseFullPinsSnapshot(R"({"ok":true,"count":1,"profile":"demo","slot":"save-1","pins":[{"id":"a"}]})",pins,&scope));
    assert(!scope.valid);
    assert(!parse(R"({"ok":true,"count":1,"profile":"demo","profile":"demo2","slot":"s","gameSync":true,"pins":[{"id":"a"}]})"));
    assert(!parse(R"({"ok":true,"count":1,"profile":"demo","slot":1,"gameSync":true,"pins":[{"id":"a"}]})"));
    assert(!parse(R"({"ok":true,"count":1,"profile":"demo","slot":null,"gameSync":"true","pins":[{"id":"a"}]})"));
    assert(ParseFullPinsSnapshot(R"({"ok":true,"count":1,"profile":"pins","slot":"pins","gameSync":true,"scopeVersion":"pins","pins":[{"id":"a","c":"encounters","encounterStatus":1,"f":0}]})",pins,&scope));
    assert(scope.valid && scope.profile=="pins" && scope.slot=="pins" && scope.scopeVersion=="pins");
    assert(ParseFullPinsSnapshot(R"({"ok":true,"count":1,"profile":"demo","slot":null,"gameSync":true,"pins":[{"id":"a","c":"encounters","encounterStatus":1,"f":0}]})",pins,&scope));
    assert(!scope.valid && EncounterToggleJson(pins[0],scope,2).empty());
    assert(!parse(R"({"ok":true,"count":1,"profile":"demo","slot":null,"gameSync":true,"scopeVersion":2,"pins":[{"id":"a"}]})"));
    assert(!parse(R"({"ok":true,"count":1,"profile":"demo","slot":null,"gameSync":true,"scopeVersion":"","pins":[{"id":"a"}]})"));
    assert(!parse(R"({"ok":true,"count":1,"profile":"demo","slot":null,"gameSync":true,"scopeVersion":"v1","scopeVersion":"v2","pins":[{"id":"a"}]})"));
    assert(parse(R"({"ok":true,"count":2,"pins":[{"id":"a","c":"encounters","f":1},{"id":"b","c":"encounters","f":0}]})"));
    assert(pins[0].encounterStatus==2&&pins[0].found&&pins[1].encounterStatus==0&&!pins[1].found);
    assert(EncounterToggleJson(pins[0],scope,1).empty());
    assert(!parse(R"({"ok":true,"count":1,"pins":[{"id":"a","c":"encounters","encounterStatus":1,"f":1}]})"));
    assert(!parse(R"({"ok":true,"count":1,"pins":[{"id":"a","c":"encounters","encounterStatus":"1","f":0}]})"));
    assert(!parse(R"({"ok":true,"count":1,"pins":[{"id":"a","c":"encounters","encounterStatus":1.5,"f":0}]})"));
    assert(!parse(R"({"ok":true,"count":1,"pins":[{"id":"a","c":"encounters","encounterStatus":3,"f":0}]})"));
    assert(!parse(R"({"ok":true,"count":1,"pins":[{"id":"a","c":"encounters","encounterStatus":0,"encounterStatus":2,"f":1}]})"));
    assert(!parse(R"({"ok":true,"count":1,"pins":[{"id":"a","c":"encounters","encounterStatus":true,"f":0}]})"));
    assert(!parse(R"({"ok":true,"count":1,"pins":[{"id":"a","c":"encounters","encounterStatus":0,"f":2}]})"));
    assert(!parse(R"({"ok":true,"count":1,"pins":[{"id":"a","c":"encounters","f":2}]})"));
    assert(!parse(R"({"ok":true,"count":1,"pins":[{"id":"a","c":"cards","encounterStatus":1,"f":0}]})"));
    assert(parse(R"({"ok":true,"count":1,"pins":[{"id":"a","c":"cards","f":1}]})"));
    assert(!SetEncounterStatus(pins[0],1)&&pins[0].found);
    // Physical locations are alternatives, only the explicitly confirmed
    // group identity is logical. Same display name alone never groups a pin.
    assert(parse(R"({"ok":true,"count":7,"pins":[{"id":"a","name":"No Paws Clause","c":"encounters","encounterStatus":2,"f":1,"encounterGroupId":"no-paws-clause","encounterGroupName":"No Paws Clause","encounterGroupSize":4},{"id":"b","c":"encounters","encounterStatus":2,"f":1,"encounterGroupId":"no-paws-clause","encounterGroupName":"No Paws Clause","encounterGroupSize":4},{"id":"c","c":"encounters","encounterStatus":2,"f":1,"encounterGroupId":"no-paws-clause","encounterGroupName":"No Paws Clause","encounterGroupSize":4},{"id":"d","c":"encounters","encounterStatus":2,"f":1,"encounterGroupId":"no-paws-clause","encounterGroupName":"No Paws Clause","encounterGroupSize":4},{"id":"repeatable","name":"No Paws Clause","c":"encounters","encounterStatus":1,"f":0},{"id":"no-paws-clause","name":"No Paws Clause","c":"encounters","encounterStatus":0,"f":0},{"id":"collectible","c":"cards","f":1}]})"));
    assert(pins.size()==7);
    assert(IsLinkedEncounter(pins[0])&&pins[0].encounterGroupSize==4&&EncounterDisplayName(pins[0])==L"No Paws Clause");
    assert(EncounterLinkedLabel(pins[0],false)==L"\u2194 Linked locations  •  4 pins");
    assert(EncounterProgressKey(pins[0])==EncounterProgressKey(pins[3])&&
        EncounterProgressKey(pins[0])!=EncounterProgressKey(pins[5]));
    assert(!IsLinkedEncounter(pins[4])&&!IsLinkedEncounter(pins[5]));
    OverlayProgressCounter groupProgress;
    int visible=0;
    for(const auto& pin:pins){groupProgress.add(pin);if(MatchesOverlayFilters(pin,state))++visible;}
    assert(groupProgress.total()==4 && groupProgress.found()==2 && visible==2);
    // Group-aggregation is defensive for any Lite caller with mismatching
    // status data, never selecting just the positive alternative.
    assert(SetEncounterStatus(pins[3],1));
    OverlayProgressCounter defensive;
    for(const auto& pin:pins) defensive.add(pin);
    assert(defensive.total()==4&&defensive.found()==1);
    // Full snapshots must have complete, consistent group identity and state.
    assert(parse(R"({"ok":true,"count":2,"pins":[{"id":"a","c":"encounters","encounterStatus":1,"f":0,"encounterGroupId":"x"},{"id":"b","c":"encounters","encounterStatus":1,"f":0,"encounterGroupId":"x"}]})"));
    assert(!parse(R"({"ok":true,"count":2,"pins":[{"id":"a","c":"encounters","encounterStatus":1,"f":0,"encounterGroupId":"x"},{"id":"b","c":"encounters","encounterStatus":2,"f":1,"encounterGroupId":"x"}]})"));
    assert(!parse(R"({"ok":true,"count":2,"pins":[{"id":"a","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"x","encounterGroupName":"One"},{"id":"b","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"x","encounterGroupName":"Two"}]})"));
    assert(!parse(R"({"ok":true,"count":2,"pins":[{"id":"a","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"x","encounterGroupSize":2},{"id":"b","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"x","encounterGroupSize":3}]})"));
    assert(!parse(R"({"ok":true,"count":2,"pins":[{"id":"a","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"x","encounterGroupSize":3},{"id":"b","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"x","encounterGroupSize":3}]})"));
    assert(!parse(R"({"ok":true,"count":2,"pins":[{"id":"a","c":"encounters","encounterStatus":1,"f":0,"encounterGroupId":"x"},{"id":"a","c":"encounters","encounterStatus":1,"f":0,"encounterGroupId":"x"}]})"));
    assert(!parse(R"({"ok":true,"count":1,"pins":[{"id":"a","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"x"}]})"));
    assert(!parse(R"({"ok":true,"count":1,"pins":[{"id":"a","c":"encounters","encounterStatus":0,"f":0,"encounterGroupName":"X"}]})"));
    assert(!parse(R"({"ok":true,"count":2,"pins":[{"id":"a","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"X"},{"id":"b","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"X"}]})"));
    assert(!parse(R"({"ok":true,"count":2,"pins":[{"id":"a","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"x","encounterGroupSize":"2"},{"id":"b","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"x","encounterGroupSize":"2"}]})"));
    assert(!parse(R"({"ok":true,"count":2,"pins":[{"id":"a","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"x","encounterGroupSize":1},{"id":"b","c":"encounters","encounterStatus":0,"f":0,"encounterGroupId":"x","encounterGroupSize":1}]})"));
    assert(!parse(R"({"ok":true,"count":1,"pins":[{"id":"a","c":"cards","f":0,"encounterGroupId":"x"}]})"));
    assert(!parse(R"({"ok":true,"count":2,"pins":[{"id":"a","c":"encounters","f":0,"encounterGroupId":"x"},{"id":"b","c":"encounters","f":0,"encounterGroupId":"x"}]})"));
    std::puts("Pin fetch gate: interleavings + HTTP snapshot validation + scoped encounter state/cycle/filter/legacy + logical group count/physical alternatives/invalid groups passed");
}
