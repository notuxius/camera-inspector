# Backlog

See the [brand support table](README.md#brand-support) for the full model list and current support status.

Start live Nikon DSLR validation with the D750 and D850. For newer readers, start with Nikon Z 5II and Z 6III, Sony α6700 and α7 V, and Fujifilm X-E5 and X-T30 III.

| Priority | Brand or USB route | Next step |
| --- | --- | --- |
| — | **Canon EOS:** legacy property | Compare USB reads with known counts on Windows. |
| — | **Canon EOS:** diagnostics | Validate high counts on Windows and compare the 80D reading with a known count. |
| — | **Canon EOS:** release event | Check live readings around 1,000-actuation boundaries. |
| — | **Canon PowerShot:** G7 X | Verify metadata on Windows. |
| 1 | **Nikon DSLR** | Verify USB metadata on Windows hardware. Check how mechanical and electronic captures advance the separate mechanical field on the D780, D850, and D6. Look for a comparable live USB counter in Nikon’s SDK. [NEF test data](https://shutteractuations.com/nikon-nef-shutter-count-research/) · [Nikon SDK](https://sdk.nikonimaging.com/information/en/) |
| 1 | **Nikon Z** | Validate NEF counter behavior after mechanical and electronic captures. Test USB metadata and look for a live counter in Nikon’s SDK. [Nikon SDK](https://sdk.nikonimaging.com/information/en/) |
| 1 | **Sony Alpha** | Compare ARW counters before and after mechanical, electronic, and electronic-front-curtain captures. Test USB metadata and investigate additional counter layouts. [Sony Remote Toolkit](https://pro.sony/en_GB/digital-imaging/camera-remote-toolkit) · [ExifTool Sony decoder](https://github.com/exiftool/exiftool/blob/master/lib/Image/ExifTool/Sony.pm) |
| 1 | **Fujifilm X** | Verify RAF image-count behavior and compare it with the separate mechanical reading in XApp. Verify USB metadata and investigate live counters. [XApp compatibility](https://www.fujifilm-x.com/global/support/compatibility/software/xapp/) · [X-T5 mechanical counter](https://www.fujifilm-x.com/en-us/support/download/firmware/cameras/x-t5/) |
| 2 | **Pentax and Ricoh** | Verify Pentax PEF and DNG count behavior for stills, Live View, and video. Validate USB metadata and investigate counters on Ricoh GR bodies. [Pentax metadata](https://exiftool.org/TagNames/Pentax.html) · [Ricoh metadata](https://exiftool.org/TagNames/Ricoh.html) |
| 2 | **Panasonic Lumix** | Field-test the Windows USB shutter and power/wake readings on the five documented firmware pairs. [Lumix Tether matrix](https://av.jpn.support.panasonic.com/support/global/cs/soft/download/d_lumixtether2.html) |
| 2 | **Camera usage counters** | Compare model-specific readouts against power cycles, sleep/wake, timed operation, and recorded clips. Add automatic readers for clip count, powered-on time, and recording time when the field and unit are established. [Panasonic operation history](https://www.panasonic.com/uk/consumer/eu-data-act/dsc.html) |
| 2 | **OM System and Olympus** | Start with the OM-1 generation and E-M1 Mark II/III. Check USB metadata and compare candidate counters with service or on-camera readings. [OM Capture compatibility](https://software.omsystem.com/omcapture/en/) |
| 3 | **Fujifilm GFX, Leica, and Hasselblad** | Validate original-file and USB sources separately. For leaf-shutter systems, track whether a value belongs to the lens, the body, or both. [Fujifilm tether compatibility](https://www.fujifilm-x.com/zh-cn/support/compatibility/software/tether-app/) · [ExifTool camera samples](https://exiftool.org/models.html) · [Hasselblad system comparison](https://master.hasselblad.com/products/compare-x1d-907x/) |

## Counter research

- **Canon EOS R7 and R10** have a candidate for offline total frame counts in original photos. The published tests include electronic frames and confirm behavior for specific firmware and file-format combinations. The R100 data is preliminary. [Canon R frame checker and sample matrix](https://github.com/4eloveek/canon-r-shutter-checker#english)
- **Fujifilm USB** has a possible read-only counter at PTP property `0xD310`. The WebUSB reader returns the full value. libgphoto2 returns the upper 16 bits. Compare raw replies against XApp and the RAF image counter after controlled mechanical and electronic captures to establish the field layout and meaning. [WebUSB implementation](https://github.com/fstanis/camerashuttercount/blob/main/src/camera.ts) · [libgphoto2 decoder](https://github.com/gphoto/libgphoto2/blob/master/camlibs/ptp2/config.c)
- **Nikon Wi-Fi** can use Nikon Pull’s D5300 session as a reference for discovery and reconnect tests. Its documented scope is PTP/IP metadata and file transfer. [Nikon Pull](https://github.com/noisetta/Nikon-Pull)

## Implementation order

1. Complete the Canon Windows and macOS hardware matrix. Verify a known shutter count over USB for each of the three Canon routes and confirm Wi-Fi discovery, pairing, and a second read after reconnecting. Record body, firmware, USB mode, operation result, and comparison count. Include bodies near a 1,000-shot boundary and diagnostic bodies above 65,535.
2. Validate more original RAW files and add counter layouts where their meaning is known.
3. Add USB reads by brand in priority order. Verify the count against a separate reading and observe which fields advance after controlled mechanical and electronic captures. Add model and firmware fixtures for both successful and unavailable results.
4. Update the support table with hardware results as checks pass. Track device identity, direct USB counts, original-file counts, precision, and available manufacturer durability ratings for each model.
