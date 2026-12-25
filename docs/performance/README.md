# Ronda rendering tests · December 2026

The reference is the production build of `4e5e354`. The new build adds the mountain backdrop, a finer gorge, aerial detail, clipped roofs, street furniture and new landmark models. See the [scene and data notes](../../README.md), the [measurements from each run](rendering-runs.json) and the [October comparison](2026-10.md).

Tests used Chrome 158.0.8127.110 with ANGLE Metal on an Apple M6. Phone and tablet runs used a touch viewport and a higher device pixel ratio on the same Mac. **These measurements cannot establish frame rates, peak memory or thermal limits on a physical phone.**

## What changed on a phone

- On a 390 × 844 screen with device pixel ratio 3, Auto draws 780 × 1688 pixels. The reference drew 585 × 1266. That gives 78% more pixels. High allows 975 × 2110 on this screen.
- The phone draws directly to the canvas. This saves two full-size colour targets and the final copy. On a desktop, a single pass combines half-resolution ambient occlusion, tone mapping and colour conversion. High uses up to 4× MSAA at or below 2.6 million pixels. Larger buffers use the extra pixels for edge detail.
- A worker builds the city in 200 m blocks. The GPU can skip blocks outside the camera and the light. The ground and buildings share the same aerial images. The closest layer can replace all coarser samples inside a tile.
- Phones use smaller material maps, a 2048 px bridge photo and a 4096 or 2048 px sky. The site uses the browser's WebP decoder. WebP reduces download size. The lower dimensions and the limit on active images control the memory needed after decoding. The site does not ship a KTX2 transcoder.
- At most three full detail images can be resident or loading. Their combined allowance is 64 MiB on phones and 256 MiB on desktops. Devices that report 2 GB or less, or support textures smaller than 4096 px, get one slot of 21.33 MiB. These limits include mipmaps and exclude previews, material maps and the sky.
- Touch devices start in Orbit. A stationary scene stops requesting frames once the camera and downloads settle. Cine remains available. Auto can lower resolution under sustained load and restore it after recovery. A steady 30 Hz cadence alone does not reduce quality.

### Repeated visits and rotation

The [texture test](../../tools/check-mobile-textures.mjs) visited eleven dates and places twice. Chrome and WebKit each reported 55 textures after both passes. During navigation the detail pool released 44 images. The highest estimate for active terrain photographs, previews, the terrain mask and their mipmaps was 96 MiB. Recovery after a lost context released all detail slots.

The [resource test](../../tools/check-mobile-resources.mjs) changes the screen orientation twice per pass and visits ten scenes with different detail settings. It counts WebGL objects that the application has created and has yet to delete. In Chrome and WebKit the counts stayed constant from the second through the fifth pass. Each ended with 62 textures, 4 framebuffers, 2620 buffers, 33 programs and 1339 vertex arrays. These counts help detect growth over repeated visits. They do not measure bytes held by the browser or graphics driver.

## Mobile browser engines

The [mobile engine log](mobile-engines.json) comes from temporary WebView hosts on the same Mac. They loaded the production modules and local assets over a loopback connection. The test page omitted analytics and added measurement code. The short tests ran with music off. Each test used the WebView's own touch, memory, viewport and WebGL capabilities. The Android emulator reported 2 GB of memory and selected the one-image profile. The two Apple simulators reported no memory value. All three exposed 16 fragment texture units.

| Simulator or emulator | WebView and CSS viewport | WebGL buffer | Cine | Bridge timeline |
| --- | --- | ---: | ---: | ---: |
| [iPhone 17](iphone-bridge.webp) | iOS 26.4, WKWebView, 402 × 778 | 804 × 1556 | 59.6 fps | 59.4 fps |
| [iPad mini](ipad-bridge.webp) | iPadOS 27.0, WKWebView, 744 × 1081 | 1488 × 2162 | 60.0 fps | 59.8 fps |
| [Pixel 8](android-bridge.webp) | Android 16, System WebView 133, 412 × 840 | 700 × 1427 | 60.0 fps | 59.2 fps |

The links show the final bridge view with the controls visible. The WebViews sit within the system safe area. These runs measure compatibility with mobile engines on the host GPU. A Safari or Chrome address bar on a real device can leave a different area for the scene.

Each engine visited the prehistoric city site, the bridge in 1793 and five views in 2026. It then ran two motion tests for 5.2 seconds each after a 1.05 second warm-up. Cine moved over the city in 2026. The timeline advanced from 1793 over the bridge. In these short runs the 95th percentile callback interval was 17–18 ms on the Apple simulators. Android recorded 16.7 ms in Cine and 16.8 ms on the timeline. All ten settled observations per engine gave zero extra scene draws over 600 ms.

### Full tours with music on mobile engines

The two phones ran separately. Each test started in prehistory and played all 303 seconds in Cine at normal speed. Android used a tap on the speaker. The iOS test host activated the speaker with `WKWebView.evaluateJavaScript`. The [music checks](../music.md#checks) also exercise touch input in three browsers.

| Engine | Frames/s | 95th percentile | Longest interval | Over 38 ms | Audio starts | More than 50 ms late |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| iPhone 17 | 58.57 | 23 ms | 51 ms | 16 | 567 | 0 |
| Pixel 8 | 59.87 | 18.6 ms | 52.6 ms | 8 | 568 | 0 |

Both tests kept the starting quality, stayed within the detail budget and finished with a running 48 kHz audio clock. Neither lost the WebGL context or drew extra frames during a 1.2 second pause in Orbit. A late start counts a source submitted more than 50 ms after its requested time on the audio clock. This test cannot detect every audible gap or measure the sound from a phone speaker.

The scene now prepares shaders before the first buildings, Puente Nuevo, the Alameda and modern detail enter the view. The table gives the longest callback interval in the first eight callbacks at each change. It includes the first shadow refresh when it falls inside that window.

| Engine | 647 BC | 1759 | 1806 | 2022 |
| --- | ---: | ---: | ---: | ---: |
| iPhone 17 | 40 ms | 40 ms | 31 ms | 45 ms |
| Pixel 8 | 33.5 ms | 26.7 ms | 24.6 ms | 22.2 ms |

The log keeps the earlier muted runs (`fullTour`) and the music runs before shader preparation and the last changes to the square and park (`musicBeforeWarmup`). In those earlier music runs the longest interval was 127.5 ms near 1806 on Android and 58 ms near 2022 on iOS. The tables above use `musicTour`. These are individual runs on a shared host. They do not isolate the effect of a single change.

In a separate Android run, starting the iPad simulator coincided with a 1.16 second pause. Auto dropped to the lowest quality and returned to the starting level. This run is in the log under `simulatorOverlap`.

### Shadow compatibility

In both Apple simulators, every hardware depth comparison returned zero, including a test against a cleared depth map. The scene showed only ambient light wherever the shadow map applied. WebGL reported no error and the same shader worked in desktop WebKit. Mobile materials now compare four nearby depth samples and blend their results. Desktop retains the hardware filter.

The controls test reads the centre of the bridge view with normal lighting, without shadows and with the sun off. It checks that direct light reaches the bridge and real shadows darken the gorge. The recovery test also checks that the old shadow target is released before the next context is used.

One earlier Android run reported `GL_INVALID_ENUM` at WebGL 2 context creation. A blank canvas on the same emulator reproduced it twice in ten rapid app launches, before any scene code ran. One other blank canvas received no context. The final probes recorded the initial error separately from errors after drawing. The application still reports a missing WebGL 2 context and keeps shader diagnostics enabled.

## Time to the first frame

Each test opened the two dates in separate, empty browser contexts. The first frame is the first animation callback that observed a submitted scene frame. The user can see the scene while optional images and geometry continue to load. The last response shows when the final local asset finished downloading. Decoding and GPU uploads can continue after that time.

| Local test | First frame, before → after | Last response, before → after | Local data, before → after |
| --- | ---: | ---: | ---: |
| Phone, 25,000 BC | 1116 → 296 ms | 1114 → 426 ms | 20.35 → 3.07 MB |
| Phone, 2026 | 1394 → 645 ms | 1744 → 714 ms | 26.21 → 9.38 MB |
| Desktop, 25,000 BC | 2115 → 332 ms | 2117 → 470 ms | 34.35 → 4.53 MB |
| Desktop, 2026 | 2405 → 672 ms | 2463 → 909 ms | 42.07 → 25.19 MB |

Each value is the median of three runs. Data totals include the document and same-origin resource bodies through the settled view, in decimal MB. They exclude headers, third-party scripts and the reference font service. The test replaces the external analytics script and font stylesheet with empty local responses. Both builds received the same mute preference and Vite preview settings. The reference opened an audio context on entry and ignored that preference. Its playback depended on the browser's autoplay policy. The updated build opened no audio device in the load tests.

In one further run per version, Chrome limited the link to 10 Mbps with 60 ms latency, disabled the cache and slowed the CPU by a factor of three.

| Phone, limited connection | First frame, before → after | Last response, before → after |
| --- | ---: | ---: |
| 25,000 BC | 16.89 → **1.63 s** | 18.69 → 3.06 s |
| 2026 | 17.81 → **2.86 s** | 24.46 → 7.89 s |

In the local 2026 phone test the median longest task fell from 684 to 115 ms. Total blocking time fell from 1330 to 66 ms. This counts the part of each observed main-thread task beyond 50 ms from navigation until the view settled.

### Scene size at entry

| 2026 view | Geometry arrays | Image estimate | Draw calls | Submitted triangles |
| --- | ---: | ---: | ---: | ---: |
| Phone, reference | 194.3 MiB | 341.9 MiB | 227 | 1,136,730 |
| Phone, updated | 75.6 MiB | 121.2 MiB | 224 | 750,366 |
| Desktop, reference | 194.3 MiB | 688.5 MiB | 772 | 3,170,407 |
| Desktop, updated | 75.7 MiB | 476.9 MiB | 361 | 835,952 |

The geometry count includes distinct arrays attached to the scene, instance attributes and the active index for each mesh. It omits alternate indices kept for other eras. The image estimate counts distinct initialized image sources, usually four bytes per pixel, plus mipmaps where applicable. Driver storage, duplicate GPU handles, render targets, CPU copies, transient decodes and browser overhead are outside this estimate. The two columns cannot give a process or video memory peak. Submission counts include the passes in the last frame, which can vary with shadow updates.

## Stationary GPU time

The fixed tests give both builds the same five camera positions, directions, 42° field of view and drawing buffer. Desktop uses half-resolution ambient occlusion and 4× MSAA in both builds. Phone uses neither. The reference phone still runs its original output pass. Each build uses its own geometry, shadow fit and materials.

| View in 2026 | Desktop, 1440 × 900 | Phone, 585 × 1266 |
| --- | ---: | ---: |
| City | 6.97 → 5.42 ms | 2.72 → 2.18 ms |
| El Tajo | 4.20 → 4.23 ms | 3.99 → 2.49 ms |
| Puente Nuevo | 6.74 → 3.97 ms | 3.16 → 2.31 ms |
| Alameda | 8.21 → 3.81 ms | 2.77 → 2.15 ms |
| Station | 7.45 → 3.06 ms | 3.90 → 1.60 ms |
| **Median** | **6.97 → 3.97 ms** | **3.16 → 2.18 ms** |

At the same resolution, median GPU time fell by 43% on desktop and 31% on the phone profile. The following Auto tests use each build's actual camera presets and resolution. Framing, subject size and the number of visible objects can change as well as pixel count.

| Auto profile | Drawing buffer, before → after | Median GPU time, before → after |
| --- | ---: | ---: |
| Phone | 585 × 1266 → 780 × 1688 | 3.16 → 3.06 ms |
| Tablet | 1536 × 2049 → 1642 × 2191 | 5.59 → 3.21 ms |
| Desktop, 1× | 1440 × 900 → 1800 × 1125 | 5.38 → 4.66 ms |
| Desktop, 2× | 2160 × 1350 → 2880 × 1800 | 7.45 → 7.06 ms |
| 4K | 3840 × 2160 in both | 16.49 → 8.33 ms |

Some Auto presets take more GPU time. The phone city view rose from 2.73 to 3.93 ms. The bridge rose from 5.38 to 7.55 ms on a 1× desktop and from 7.45 to 8.10 ms on a 2× desktop. The 2× and 4K reference profiles used 4× MSAA. The updated profiles use a single sample per pixel at those sizes.

Each view used five warm-up draws followed by 40 valid WebGL 2 timer queries with cached shadows. The tool checks query availability and rejects disjoint samples. Each fixed profile and phone Auto ran five times per build. Other profiles ran three times. The tables give the median of the run medians for each view, then the median of those five views. The JSON arrays follow the order in the fixed table. GPU clocks and browser scheduling vary between runs. Small differences can be noise. GPU time excludes JavaScript, the page compositor, display refresh and asset loading.

## Moving camera and playback

The short tests run for 3.2 seconds after 1.1 seconds of motion. One orbits the city in Cine in 2026. The other plays the timeline from 1880 over El Tajo. The tool counts submitted scene frames per second and records animation callback intervals separately.

| Updated build | Cine frames/s | Cine 95th percentile | Timeline frames/s | Timeline 95th percentile |
| --- | ---: | ---: | ---: | ---: |
| Chrome, phone | 60.00 | 16.7 ms | 60.00 | 16.8 ms |
| Chrome, 1× desktop | 60.00 | 16.7 ms | 60.00 | 16.7 ms |
| Chrome, 2× desktop | 60.00 | 16.7 ms | 60.00 | 16.7 ms |
| Chrome, tablet | 60.00 | 16.8 ms | 60.00 | 16.7 ms |
| Chrome, 4K | 60.00 | 16.8 ms | 60.00 | 16.7 ms |
| WebKit 27.2, phone | 60.01 | 18 ms | 59.99 | 18 ms |

The phone and 1× desktop Chrome results are medians of three runs. The other rows show one run each. The settled Orbit test on these profiles submitted zero additional frames in one second.

A separate playback at twice normal speed held the bridge in view from 1950 to 2026. It averaged 59.87 frames/s over 29.04 seconds. One callback interval exceeded 38 ms. It lasted 57.8 ms when the modern city appeared in 2022.

### Full tour on the smallest profile

Chrome played from 25,000 BC to 2026 at normal speed in Cine, starting with the prehistoric assets. No visit to the later dates warmed their images. This run used the same 10 Mbps link, 60 ms latency and 3× CPU slowdown as the load test. The test set `navigator.deviceMemory` to 2 to select the single-image profile. This hint does not enforce a 2 GB RAM limit.

The tour submitted 18,176 frames in 303.05 seconds, or **59.98 frames/s**. Median, 95th and 99th percentile callback intervals were 16.6, 22.9 and 24.5 ms. Only one interval exceeded 38 ms. It lasted 39.8 ms near the year 945. The detail image pool peaked at 21.33 MiB. The renderer stayed at the starting quality. It refreshed shadows on 3,508 frames.

The music ran throughout this tour. The test observed 567 audio starts and none more than 50 ms late. The Web Audio clock reached 303.06 seconds at 48 kHz. The longest intervals at the four [scene changes](#full-tours-with-music-on-mobile-engines) were 21.9, 25, 20.2 and 26.9 ms, in chronological order.

## Repeat the checks

Use a recent Node.js version supported by Vite 8, a WebGL 2 capable GPU and installed Chrome. The scripts use Playwright Core. Use `npx playwright-core install webkit firefox` for the optional engine checks. Build and serve the current checkout in one terminal.

```sh
npm ci
npm run build
npm run preview -- --host 127.0.0.1 --port 5319
```

Run the tests one at a time from a second terminal. Use another output directory for each comparison build.

```sh
site=http://127.0.0.1:5319
results=/tmp/ronda-check
for browser in chrome webkit firefox
do
  PW_BROWSER=$browser npm run check -- "$site" "$results/$browser"
  PW_BROWSER=$browser npm run check:music -- "$site" "$results/$browser"
done
for browser in chrome webkit
do
  for test in controls mobile mobile-resources mobile-textures mobile-trees fallbacks
  do
    PW_BROWSER=$browser npm run "check:$test" -- "$site" "$results/$browser-$test"
  done
done
```

These checks cover nine dates, 22 viewpoints, scene and label changes, bilingual controls, touch navigation, rotation, the photo archive, idle rendering, tree detail, texture limits and eviction. The fallback checks also simulate a missing worker, a damaged download, restricted GPU capabilities and a missing WebGL 2 context. The mobile checks exercise context loss and restoration when the browser supports the extension.

The geometry and historical checks import source modules directly. Start `npm run dev -- --host 127.0.0.1 --port 5320` for those checks.

```sh
for test in geometry modern history
do
  npm run "check:$test" -- http://127.0.0.1:5320
done
```

Use the same benchmark scripts in this checkout for the two production builds. Run each profile repeatedly with the machine otherwise idle. An unavailable or disjoint GPU timer invalidates that run. Each GPU command writes a JSON file and a screenshot per view. Each runtime command writes one JSON file.

```sh
for profile in fixed phoneFixed phone desktop retina tablet uhd
do
  npm run benchmark -- "$site" "$results/gpu-$profile" "$profile"
done
for profile in phone desktop retina tablet uhd
do
  npm run benchmark:runtime -- "$site" "$results/runtime-$profile" "$profile"
done
PW_BROWSER=webkit npm run benchmark:runtime -- "$site" "$results/webkit-phone" phone
MOBILE_NETWORK=1 npm run benchmark:runtime -- "$site" "$results/slow-phone" phone
PLAYBACK_TEST=1 npm run benchmark:runtime -- "$site" "$results/bridge" phone
TOUR_MUSIC=1 PLAYBACK_TEST=full MEMORY_GB=2 MOBILE_NETWORK=1 npm run benchmark:runtime -- "$site" "$results/tour" phone
```

For a physical device test, record a full Cine tour and a walk from the bridge into the old town on an iPhone and a mid-range Android phone. Check the first frame, interval distribution, heat, peak process memory and any WebGL context loss. Repeat after rotation, a background tab switch and a return to the city in 2026. The browser benchmarks do not simulate those hardware limits.
