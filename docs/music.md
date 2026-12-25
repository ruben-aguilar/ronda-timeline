# Music and playback

The speaker on the timeline turns the music on or off without pausing the tour.
The volume slider is in **Settings**. Music is on by default at 35%. The player
opens the audio device only after a tap, a click or a key press. A first tap
on the speaker can mute the tour before any audio starts.

The two controls share a setting. A volume of zero mutes the player. The
speaker restores the last audible volume. Local storage retains both choices
between visits when it is available. With storage blocked, the controls still
work for the current visit. Changing the language does not reset playback.

## The existing score

The original soundtrack uses Web Audio to simulate plucked strings.
The four arrangements in [music.ts](../src/music.ts) accompany the early
landscape, the medieval city, the later city and the Civil War. They interpret
these periods. There is no claim that they reproduce historical performances
in Ronda. The score, tempos and string samples are unchanged. No recording or
sample download is required.

The player measures the root mean square level over the first 350 ms of each
sample once. It stores a gain correction with the sample. The gain stays
between 0.78 and 1.43 times the original. This reduces differences between
registers while preserving the written accents. The direct sound and the
existing room return share a 60 Hz high-pass filter and a 2550 Hz low-pass
filter. A compressor limits peaks before the volume control.

When the arrangement changes, the current sound fades over 800 ms. The next
arrangement enters after 180 ms. Moving across several chapters quickly
cancels pending starts from earlier chapters. Moving within an arrangement
keeps its place. Pausing the timeline leaves the music on for exploration.

The scheduler looks ahead by 280 ms on the Web Audio clock. After a long
delay, it continues with a fresh start time to avoid stacking late sounds.
Muting fades the output and suspends the audio context. Leaving the tab
or navigating away stops the scheduler. A visible page can resume after a
tab switch or a return from the browser's page cache.

## Checks

Run the [browser checks](performance/README.md#repeat-the-checks) against
the built site. The music test observes the application's own audio graph.
It checks sample decay and level, the output signal at two volumes, mute on
first tap, a change of era, a 1.35 second main-thread stall, suspension and
return, saved settings, blocked storage, device failure and retry, the two
languages, and mobile touch targets. It runs in Chrome, WebKit and Firefox.

In the December 2026 tests, the observed peak at 35% volume ranged from
0.084 to 0.088 across the three browsers. At full volume it ranged from
0.215 to 0.220. These are absolute sample values on the output bus, with
1.0 as full scale. Each check sampled 24 short windows near the start of
the 1793 arrangement. Levels vary with the passage and the room effect.

Set `TOUR_MUSIC=1` with `PLAYBACK_TEST=full` to run the five-minute tour
with music. This test records the audio clock and counts starts more than
50 ms late. See the [mobile results](performance/README.md#full-tours-with-music-on-mobile-engines).
A running clock and a signal below clipping do not measure speaker quality
on a phone.
