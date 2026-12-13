import type { Image } from "../shared/protocol";
export function claudeMessage(prompt: string, images: Image[]): string;
export function imageFiles(images: Image[]): {
  args: string[];
  remove: () => void;
};
