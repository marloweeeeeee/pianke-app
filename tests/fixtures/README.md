# 合成图片

两张图片均为生成的纯色色块，不来自用户。回归见 ../phone.mjs，使用真实容器和编码测试，文件名和 MIME 在测试时改写。可在隔离目录用 Pillow 13.0.0 与 pillow-heif 1.9.0 生成等价样本，运行测试无需 Python 图像库。

~~~py
from PIL import Image
import pillow_heif
pillow_heif.register_heif_opener()
photo = Image.new("RGB", (5712, 4284), "#49756a")
photo.paste("#c89c58", (0, 0, 2000, 4284))
from PIL.TiffImagePlugin import IFDRational as R
ex = Image.Exif()
ex[0x8769] = {0x9003:"2022:06:18 09:17:03",0x9011:"+08:00",0x9291:"123",0xa431:"synthetic-secret"}
ex[0x8825] = {1:"S",2:(R(31),R(15),R(1,2)),3:"W",4:(R(121),R(30),R(0))}
photo.save("camera.heic", quality=82, exif=ex.tobytes())
Image.new("RGB", (1600, 1600), "#abc8de").save("download.avif", quality=75)
~~~
