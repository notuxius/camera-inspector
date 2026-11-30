# Connect a camera over Wi-Fi

Camera Inspector looks for Canon EOS cameras in computer pairing mode. To connect by address, the camera must support PTP/IP. Available readings vary by model and Wi-Fi mode. [Wi-Fi models and hardware validation status](../README.md#wi-fi-scanning-models) · [Canon PTP/IP pairing trace](https://julianschroden.com/post/2023-05-10-pairing-and-initializing-a-ptp-ip-connection-with-a-canon-eos-camera/)

## Set up the camera and network

- **Canon EOS R8 and similar models.** Select **Connect to EOS Utility** and enable Wi-Fi if prompted. Choose **Add a device to connect to** for a new pairing, or select your saved Camera Inspector connection. On the R8, press **INFO** on the screen showing the network name and password to use a router. [Canon EOS R8 pairing guide](https://cam.start.canon/en/C013/manual/html/UG-07_Network_0050.html)
- **Canon EOS 80D.** Enable **Wi-Fi/NFC**, then choose **Wi-Fi function** → **Remote control (EOS Utility)** → **Easy connection**. [Canon EOS 80D pairing guide](https://ph.canon/en/support/8203546100)
- **Other cameras with PTP/IP.** Follow the camera manual to enable compatible Wi-Fi connectivity. For a Nikon D5300, see the [manual IP example](#nikon-d5300-example-using-manual-ip-entry).

Join the camera and computer to the same local network. If the camera displays its own Wi-Fi network name and password, join that network from your computer and stay connected if it reports no internet access. For a new Canon pairing, select **OK** on the camera to start pairing. Quit EOS Utility and any other camera apps on the computer.

## Connect in Camera Inspector

1. Select **Scan over Wi-Fi**. On a macOS build, allow local network access if prompted.
2. When the scan finds one camera, it fills in its IP address. If it finds several, choose one under **Discovered cameras**. The list shows each camera’s name when available and refreshes while the dialog is open. Your selection or typed address stays in the field during refreshes. If the list is empty, choose **Find cameras** once the camera is waiting to pair, or type its IPv4 address into **Camera IP address**. Look for the address in the camera’s network information or your router’s connected devices list. Enter just the address, such as `192.168.1.42`. Camera Inspector uses TCP port `15740` automatically.
3. Select **Connect**. Check the camera screen and approve pairing with **Camera Inspector** if prompted. The dashboard shows **Camera connected** when it receives a reading.

To refresh the reading, select **Scan over Wi-Fi**, confirm the camera address, and select **Connect**.

### Nikon D5300 example using manual IP entry

On the camera, open **Setup** → **Wi-Fi** → **Network connection** → **Enable**. Go to **Network settings** → **View SSID**, then join that Wi-Fi network from your computer. In Camera Inspector, select **Scan over Wi-Fi**, try `192.168.1.1` as the camera address, and select **Connect**. This camera’s PTP/IP support was verified with Nikon Pull and still needs hardware testing with Camera Inspector. [Nikon D5300 Wi-Fi manual](https://download.nikonimglib.com/archive3/2Pnka00a3Hjt04DYIAO00pxxNF72/D5300VRRM_%28En%2904.pdf) · [Default IP address](https://dslrdashboard.info/connection-screen-buttons/) · [Nikon Pull hardware notes](https://github.com/noisetta/Nikon-Pull#readme)

## If the connection fails

- **No cameras found**. Make sure the camera is awake and waiting for a computer connection. Try manual IP entry. If you are on guest Wi-Fi, try the main network or join the camera’s own Wi-Fi. Guest networks can prevent devices from reaching one another.
- **Could not read the camera**. Check that you used the camera’s current IP address and approved any pairing prompt. If the saved pairing fails, start a new pairing on the camera and try again with other camera apps closed.
- **Connected, but some fields say Not read**. A wireless read may provide only the model, firmware, and serial number. Try a [USB scan](connect-usb.md) for storage checks, diagnostics, and a shutter count where your model supports it.
