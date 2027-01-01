# The screen inside Noyau

Control of the computer that runs Noyau from the page itself, on macOS: the screen helper captures and encodes (ScreenCaptureKit,
H.264), the server relays on its own address, the page decodes (WebCodecs) and sends the mouse and keyboard back.

Off until the computer owner turns it on in Remote control ("Show this screen inside Noyau"); while off the server refuses
the confirmation and the socket. It stays off until the thresholds below are measured with the owner.

## Thresholds, written before any measurement

Measured with the signed helper, on the local network, on the Mac Studio with its usual load noted beside each figure.

| Figure | How | Accepted | Choice reviewed if, after one round of tuning |
|---|---|---|---|
| Pictures per second | 1080p, a 60 fps test video for 60 s, distinct pictures drawn | at least 50 | under 30 |
| Click to picture | a test page that changes colour on click, 100 clicks, the viewer's own clock | p50 at most 80 ms, p95 at most 130 ms | p50 over 150 ms |
| Processor, moving screen | helper plus Noyau server, 1080p video | at most 25 % of one core | over 60 % |
| Processor, still screen | same, nothing moving | at most 3 % of one core | over 10 % |
| Data, still screen | bytes received by the page over 60 s | under 0.2 Mbit/s | over 1 Mbit/s |
| Stop | viewer closed or Stop pressed | capture ends within 2 s | any capture left running |

The encoder alone (generated pictures, no capture) gave 57 to 60 pictures per second at 5 to 7 ms each on the Mac Studio on
30 December 2026, under a load of 13 to 18 on 18 cores.
