#pragma once
#ifndef LGT_NATIVE_VISE_MOCK_ONLY
#error The direct VISE story/load gate is synthetic-only; active host evidence is not established.
#endif
#include <array>
#include <cstdint>
#include <limits>
#include <optional>
#include <string>

namespace lootgoblin::native_vise::candidate {
inline constexpr uint32_t kStory000=0x5B5EEFFEu;
inline constexpr std::array<uint32_t,5> kKnownOtherModes{
    0x609AE393u,0x62C09CC6u,0x8D3A6A32u,0xA4F76795u,0xC4986FCDu
};
inline bool known_other(std::optional<uint32_t> v){
    if(!v)return false;
    for(const auto m:kKnownOtherModes)if(*v==m)return true;
    return false;
}
// All these observations are *synthetic inputs*, not values fetched from a
// raw PE global, process id, clock, latest-written save or guessed VISE signal.
// No public NativeDirect producer currently establishes this complete contract.
struct OwnerTick {
    uint64_t owner=0,sequence=0;
    bool trusted=false;
    bool operator==(const OwnerTick&) const=default;
};
struct LoadedSlot {
    std::string profile,record;
    uint64_t generation=0; // independently witnessed successful load generation
    bool operator==(const LoadedSlot&) const=default;
};
struct LoadEvent {
    LoadedSlot slot;
    bool trustedSuccessfulLoad=false;
};
struct StorySample {
    std::optional<uint32_t> current,requested;
    // Explicit confirmed non-transition only; no guessed numeric phase.
    std::optional<bool> phaseTransition,loadPending,restorePending;
    std::optional<OwnerTick> owner;
    std::optional<LoadedSlot> loaded;
};
class StoryGate {
public:
    static constexpr unsigned armTicks=30;
    struct Ticket {
        uint64_t id=0;
        bool actionAllowed=false;
        bool operator==(const Ticket&) const=default;
    };
    bool latched()const{return latched_;}
    unsigned streak()const{return streak_;}
    bool armed()const{return !latched_&&active_.has_value()&&streak_>=armTicks;}

    // This is a separate trusted event from a future game-supported load
    // observer. Merely seeing identical Story000 modes cannot issue it.
    bool report_load(const LoadEvent& e){
        if(latched_)return false;
        // A replayed prior trusted load event cannot replace or revoke a
        // newer already established generation; unknown events fail closed.
        if(e.trustedSuccessfulLoad&&valid_slot(e.slot)&&e.slot.generation<=lastGeneration_)return false;
        revoke_slot();
        if(!e.trustedSuccessfulLoad||!valid_slot(e.slot))return false;
        lastGeneration_=e.slot.generation;
        active_=e.slot;
        // A newly loaded slot has to arm from scratch regardless of old ID.
        return true;
    }

    std::optional<Ticket> begin(const StorySample& before){
        if(!safe(before))return std::nullopt;
        if(pending_){
            revoke_slot(); // overlapping/abandoned prior callback is unknown
            return std::nullopt;
        }
        const auto who=*before.owner;
        // The trusted sequence is process-wide, not a local clock or a
        // per-thread counter. Reject ABA replay even after an owner change.
        if(lastOwner_&&who.sequence<=lastOwner_->sequence){
            revoke_slot();
            return std::nullopt;
        }
        if(!lastOwner_||who.owner!=lastOwner_->owner||
           lastOwner_->sequence==std::numeric_limits<uint64_t>::max()||
           who.sequence!=lastOwner_->sequence+1)streak_=0;
        if(nextTicket_==std::numeric_limits<uint64_t>::max()){
            latch();return std::nullopt;
        }
        Ticket t{++nextTicket_,armed()};
        pending_=Pending{t,who,*active_};
        return t;
    }

    // Adapter checks this immediately before and after every guarded call
    // (not just once for a tick). Observation is not itself a published mark.
    bool ready(const Ticket& ticket,const StorySample& sample){
        if(!pending_||pending_->ticket!=ticket)return false; // obsolete ticket has no authority
        if(!safe(sample))return false;
        if(pending_->owner!=*sample.owner||pending_->slot!=*sample.loaded){
            revoke_slot();return false;
        }
        return pending_->ticket.actionAllowed;
    }

    // Verify same trusted callback owner and same loaded generation at end.
    // The first 30 complete clean callback pairs only arm; the next pair can
    // publish a result. An invalid pre/post pair discards the whole result.
    bool end(const Ticket& ticket,const StorySample& after){
        if(!pending_||pending_->ticket!=ticket)return false; // do not poison a newer load
        if(!safe(after))return false;
        if(pending_->owner!=*after.owner||pending_->slot!=*after.loaded){
            revoke_slot();return false;
        }
        const bool allowed=pending_->ticket.actionAllowed;
        lastOwner_=pending_->owner;
        pending_.reset();
        if(streak_<armTicks)++streak_;
        return allowed;
    }
private:
    struct Pending{Ticket ticket;OwnerTick owner;LoadedSlot slot;};
    bool latched_=false;
    unsigned streak_=0;
    uint64_t lastGeneration_=0,nextTicket_=0;
    std::optional<OwnerTick> lastOwner_;
    std::optional<LoadedSlot> active_;
    std::optional<Pending> pending_;

    static bool valid_slot(const LoadedSlot& s){
        return !s.profile.empty()&&!s.record.empty()&&s.generation!=0;
    }
    void revoke_slot(){
        streak_=0;active_.reset();pending_.reset();
        // Keep generation and last observed owner tick to reject stale replay.
    }
    void latch(){latched_=true;revoke_slot();}
    bool safe(const StorySample& s){
        if(latched_)return false;
        // Known non-story content or explicit mode-transition phase latches
        // for the process. A never-seen mode/default is unknown, not offline.
        if(known_other(s.current)||known_other(s.requested)||s.phaseTransition==true){
            latch();return false;
        }
        if(s.current!=kStory000||s.requested!=kStory000||
           s.phaseTransition!=false||s.loadPending!=false||s.restorePending!=false||
           !s.owner||!s.owner->trusted||!s.owner->owner||!s.owner->sequence||
           !s.loaded||!active_||*s.loaded!=*active_){
            revoke_slot();return false;
        }
        return true;
    }
};
} // namespace lootgoblin::native_vise::candidate
