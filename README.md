# Ant Terrarium

> A big glass ant terrarium that runs itself in your browser, in 3D. Feed it, mist it, or just watch the hive grow.

**Open it: https://demidummy.github.io/ant-terrarium/**

A queen and sixteen workers start with one room. They dig a hive in three dimensions, haul the sand up to a crater, forage, lay scent
trails, raise larvae, stock larders and carry their dead to a graveyard. Left alone for an hour, a colony reaches about 550 ants and
50 rooms. Hatchlings start small and pale and grow up, and big colonies raise soldiers. Every ant has a name. The colony is saved in
your browser and lives on for up to 10 minutes of the time you are away.

| Control | What it does |
| --- | --- |
| Drag, wheel or pinch | Look around, zoom. Right-drag or shift-drag slides the view |
| Look (1) | Click an ant to put her under the magnifying glass, then "Go with her" to ride along |
| Crumb (2), Berry (3) | Drop food. Scouts find it, then recruit others by scent |
| Mist (4) | Hold and drag to water. Damp plants grow faster and drop more seeds |
| Tap (5) | Tap the glass. They hate it |
| Soil, Slice | Make the soil more or less see-through, or cut away the side facing you |
| Scent, Speed | Show the scent trails; run at 1×, 4× or 15× |
| N / Q / G / H / Esc | Random ant / queen / go with her / back to the room / let go |
| Space, arrows, + and - | Pause, turn, zoom |

Needs a browser with WebGL 2. Plain HTML, CSS and JavaScript with no libraries: `sim.js` is the colony, `shapes.js` the room and the
ants' bodies, `render.js` draws it all, `main.js` holds the controls, saving and the clock.
