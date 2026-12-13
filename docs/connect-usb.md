# Connect a camera over USB

## Connect and scan

1. Charge the camera battery. With the camera off, plug a USB **data cable** into the camera’s data port and directly into your computer.
2. Turn the camera on and keep it awake. If it asks how to connect, choose the camera’s photo import, PC connection, or PTP/MTP mode. See the examples below for specific models.
3. Close any tethering or photo import app that opens automatically, such as EOS Utility. On a macOS build, allow camera access if prompted.
4. In Camera Inspector, select **Scan over USB**. On v0.9.0, the button is **Scan for cameras**. If several cameras are detected, select yours under **Connected cameras**.
5. Look for **Camera connected** and check that the dashboard shows your camera model. Select the scan button again to refresh the reading.

## Camera menu examples

| Camera | Setting to try |
| --- | --- |
| Canon EOS RP | End any active Wi-Fi connection and turn off **Time-lapse movie** before connecting the USB cable. If the shutter count is still blank, close EOS Utility, switch the camera off and on, and scan again. [Canon EOS RP troubleshooting](https://support.usa.canon.com/kb/s/article/ART173831) |
| Canon EOS R8 | **Choose USB connection app** → **Photo Import/Remote Control**. [Canon EOS R8 manual](https://cam.start.canon/en/C013/manual/html/UG-08_Set-up_0270.html) |
| Canon EOS 80D | Under **Wireless communication settings**, set **Wi-Fi/NFC** to **Disable** before plugging in. If communication still fails, disable **Time-lapse movie**. [Canon EOS 80D connection help](https://www.canon.com.au/support/sims-content?cid=A966D14A39D74179808986DCF60BAE73&pid=34e72355beb849bc8102cae315dd95d2) · [Canon EOS 80D manual, p. 495](https://gdlp01.c-wss.com/gds/0/0300022720/03/EOS_80D_Instruction_Manual_EN.pdf#page=495) |
| Nikon Z 8 | In the network menu, choose **USB data connection** → **MTP/PTP**. Plug the cable into the camera’s **USB data** connector. [Nikon USB settings](https://onlinemanual.nikonimglib.com/z8/en/nwm_usb_%20data_connection_363.html) · [Nikon Z 8 USB ports](https://onlinemanual.nikonimglib.com/z8/en/computers_connecting_via_usb_89.html) |
| Sony α7 IV | Choose **Setup** → **USB** → **USB Connection Mode** → **MTP**. If prompted when you plug in, select **Image Transfer (MTP)**. [Sony α7 IV help guide](https://helpguide.sony.net/ilc/2110/v1/en/contents/TP1000616544.html) |
| Fujifilm X-E5 | In **Network/USB Setting**, set **Connection Mode** to **USB CARD READER**. Set **USB Power Supply/Comm Setting** to **AUTO** or **POWER SUPPLY OFF/COMM ON**. [Fujifilm X-E5 USB instructions](https://app.fujifilm-dsc.com/en/manual/x-e5/connections/usage_usb/#connecting_the_camera_and_computer) |

## If the scan gets stuck

- **No camera detected**. Try another data cable and another USB port on the computer. If the camera only charges or appears as a removable drive, check its USB mode. Reconnect and scan again.
- **Camera could not be opened**. Wake the camera and close any other program using it. If a wireless session is active, end it on the camera before reconnecting the USB cable.
- **Connected, but the shutter count is blank**. Check what your model can report. For supported Nikon, Fujifilm, Sony, Pentax, and Ricoh files, select **Open original photo** and choose an unedited photo from the camera to check for a saved counter. [Brand support](../README.md#brand-support) · [Original-photo counters](../README.md#original-photo-counters)
