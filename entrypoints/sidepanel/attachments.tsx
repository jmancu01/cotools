import { useEffect, useRef, useState } from "react";
import { I } from "../../extension/kit.js";
import { imageTypes, type Image } from "../../shared/protocol";

export const source = (image: Image) =>
  `data:${image.mimeType};base64,${image.data}`;

// Models read about 1,568px on the long side. Anything bigger only costs time and storage.
const longest = 1568;

export async function readImage(file: File): Promise<Image> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // Screenshots stay sharp as PNG; photos and very large files go as JPEG.
  let url = canvas.toDataURL(
    file.type === "image/jpeg" ? "image/jpeg" : "image/png",
    0.9,
  );
  if (url.length > 3_000_000) url = canvas.toDataURL("image/jpeg", 0.85);
  const mimeType = url.slice(5, url.indexOf(";"));
  if (!imageTypes.includes(mimeType)) throw new Error("Unsupported image.");
  return { mimeType, data: url.slice(url.indexOf(",") + 1) };
}

// Thumbnails, in the composer (removable) and in sent messages. Click one to see it full size.
export function Thumbs({
  images,
  remove,
}: {
  images: Image[];
  remove?: (index: number) => void;
}) {
  const [open, setOpen] = useState<number>();
  return (
    <div className="thumbs">
      {images.map((image, i) => (
        <span key={i} className="thumb">
          <button
            type="button"
            className="view"
            aria-label={`Preview image ${i + 1}`}
            onClick={() => setOpen(i)}
          >
            <img src={source(image)} alt={`Attached image ${i + 1}`} />
          </button>
          {remove && (
            <button
              type="button"
              className="drop"
              aria-label={`Remove image ${i + 1}`}
              title="Remove"
              onClick={() => remove(i)}
              dangerouslySetInnerHTML={{ __html: I.x }}
            />
          )}
        </span>
      ))}
      {open !== undefined && images[open] && (
        <Preview
          images={images}
          index={open}
          show={setOpen}
          close={() => setOpen(undefined)}
        />
      )}
    </div>
  );
}

function Preview({
  images,
  index,
  show,
  close,
}: {
  images: Image[];
  index: number;
  show: (index: number) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog
      ref={dialog}
      className="preview"
      aria-label="Image preview"
      // Unmounting takes it off the screen; "close" alone can wait for a frame that a hidden panel never draws.
      onClick={close}
      onCancel={close}
      onClose={close}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (step) show((index + step + images.length) % images.length);
      }}
    >
      <img src={source(images[index]!)} alt={`Attached image ${index + 1}`} />
      <button type="button" aria-label="Close preview" autoFocus>
        <span dangerouslySetInnerHTML={{ __html: I.x }} />
      </button>
    </dialog>
  );
}
