# The Last Watch — style bible

How the film looks and sounds, and where every object is. The story is in
[treatment.md](treatment.md).

## Look

- Stark black-and-white, orthochromatic: pale skin, chalky sky, wool and wet
  rock nearly black
- Hard practical light, crushed shadows, silver halation, coarse 35mm grain,
  slight gate weave
- Salt haze, real spray, condensation. Maintained but worked hard; never a museum
- Square frame, 1:1 from keyframe to delivery. Nothing is cropped later
- 24fps, realtime motion, no slow motion, no colour tint

## Tonal arc

1. s01–s03, dusk: pearl-grey sky, white tower
2. s04–s10, storm: black sea, white pools of light indoors
3. s11, dawn: silver, clear air
4. s12, next dusk: one clean white beam through haze

## Camera

- **Apart (s02, s03):** machinery or a door divides the frame between them
- **Pride (s05):** he fills the foreground; she is behind bars of iron
- **Crisis (s06–s08):** low, tight, fast, hard cuts
- **Choice (s09):** the camera locks. Hands act; the frame does not
- **Together (s09 on):** both of them in one undivided frame
- **Sea (s04, s06, s10):** boat, reef and open water always readable together

## The light is the clock

The viewer must always know whether the beam is turning. In the machinery room
one bar of lamplight, falling down the open stairwell onto the wall, says it: still means stopped, moving means safe.

| Shots | Lamp | Lens |
| --- | --- | --- |
| s01–s04 | unlit | still |
| s05 | lit | turns, then stops aimed inland |
| s06–s08 | lit | stopped; no light reaches the sea |
| s09 | lit | starts again on the motor |
| s10–s11 | lit | turning |
| s12 | unlit, then lit | turning on the repaired drive |

## Objects

One row per object, and where it is when each shot ends. This is the only place
continuity is written down; check it before changing any prompt.

| Object | State |
| --- | --- |
| **Iron key** | Keeper's belt s02–s06 (used in s03 and s05). Dropped, then returned to him by the relief s07. Keeper's belt s08. Relief's hand s09. She returns it and he gives it back s11. Lamp-room ledge s12 |
| **Grey meter** | Finds the worn link s03. Clamped to the repaired drive, then lamp-room ledge s12 |
| **New link** | Dropped back in the relief's tool roll s03. Held out again s05. In the chain s12 |
| **Motor case** | Relief carries it s01. By the entrance wall s02–s07. Carried up and the motor bolted on s08. Driving the lens s09–s11 |
| **Drive chain** | One worn link s03–s04. Parted s05–s11. New link s12 |
| **Keeper's left palm** | Cut s07. Bandaged s08–s11 |
| **Right hands** | Hers refused s02. Hers asks for the key s08. His offered and taken s11 |
| **Two mugs** | Opposite ends of the table s02. Touching s11 |
| **Suitcase** | Shut s01. Carried out s11 |
| **Boat** | Engine and steering always work. Only sight of the channel is lost s06, and returned s10 |

## Cast

Wording lives in [characters.json](characters.json) and reaches each prompt
through `vs cast sync`. Nobody changes clothes. Faces are kept out of most
keyframes because the video provider can refuse realistic faces in a first
frame; hands and posture carry the performance instead.

## Sound

Clips carry natural sound only: wind, rain, surf, gulls, footsteps, iron, gears,
motor, diesel. Score is mixed at `vs stitch`.

**The horn sounds three times and never otherwise.** s06 is the call, s09 is
what opens his hand, s10 is the answer.

## Never

- Readable text, logos, flags, uniforms, dates or place names
- Extra people, rescue crews or crowds
- Failed steering or a dead boat engine
- Lightning as the cause of anything
- A card or caption that explains the ending
