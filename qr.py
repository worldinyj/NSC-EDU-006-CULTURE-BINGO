"""Optional local SVG QR encoder (ReportLab). No external network."""
import sys
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing
from reportlab.graphics import renderSVG
q=QrCodeWidget(sys.argv[1],barWidth=240,barHeight=240)
b=q.getBounds()
d=Drawing(b[2]-b[0],b[3]-b[1]);d.add(q)
print(renderSVG.drawToString(d))
