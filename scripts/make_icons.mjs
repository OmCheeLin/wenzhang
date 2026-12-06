// 由 assets/thumb.jpg 生成 PWA 图标；PNG 产物提交进仓库，运行时不依赖 sharp
import sharp from "sharp";

const src = "assets/thumb.jpg";
const sizes = [
  [192, "assets/icon-192.png"],
  [512, "assets/icon-512.png"],
  [180, "assets/icon-180.png"],
];

for (const [size, out] of sizes) {
  await sharp(src)
    .resize(size, size, { fit: "cover", position: "attention" })
    .png({ quality: 90, compressionLevel: 9 })
    .toFile(out);
  console.log(`已生成 ${out} (${size}x${size})`);
}
