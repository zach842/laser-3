# Laser Timer PWA — Bullseye v2b

- Non-blocking calibration (prevents camera freeze)
- Downscaled ArUco detection for low-power devices
- Manual 4-click calibration fallback
- Robust HSV red-flash detection + morphology
- WebAudio on START for reliable beeps and steel ping

**Use**
1) Place bullseye with corner ArUco (10–13).  
2) Press **START** → calibration runs up to 8s.  
3) If it can’t lock, press **Calibrate** → manual (click 4 corners).  
4) 10s countdown with beeps → shoot; steel ping and scoring per hit.  
