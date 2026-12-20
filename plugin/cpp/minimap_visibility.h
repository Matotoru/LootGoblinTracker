#pragma once

// Some hosts return zero for unsupported queries. Only trust a transition
// away from gameplay after seeing a working gameplay camera in this session.
struct MinimapVisibility {
    bool seenGameplay = false;

    bool hidden(bool cinematic, bool valid, bool gameplay) {
        if (valid && gameplay) seenGameplay = true;
        return cinematic || (seenGameplay && valid && !gameplay);
    }
};
