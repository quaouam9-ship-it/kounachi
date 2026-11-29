// Réduction d'une photo dans le navigateur avant envoi : plus rapide sur un
// réseau mobile, et convertit en JPEG (les photos HEIC d'iPhone comprises,
// quand le navigateur sait les ouvrir).
export async function compressPhoto(file: File, maxSide = 1600, quality = 0.85): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) return file;
    return new File([blob], "ticket.jpg", { type: "image/jpeg" });
  } catch {
    return file; // le serveur refusera proprement un format qu'il ne sait pas lire
  }
}
