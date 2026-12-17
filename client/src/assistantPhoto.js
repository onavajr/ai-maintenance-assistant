// Re-encode locally to remove original metadata and bound dimensions and upload size.
export async function preparePhoto(file) {
  if (!file || !['image/jpeg','image/png','image/webp','image/heic','image/heif'].includes(file.type) || file.size > 15 * 1024 * 1024) {
    throw new Error('Choose a JPEG, PNG, WebP or supported phone photo under 15 MB.')
  }
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 60_000_000) throw new Error('Photo dimensions are too large.')
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Photo processing is not available.')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.85, 0.7, 0.55, 0.4]) {
      const encoded = canvas.toDataURL('image/jpeg', quality)
      if (encoded.startsWith('data:image/jpeg;base64,') && encoded.length <= 800023) return encoded
    }
    throw new Error('Photo could not be compressed enough. Try a closer view of the label.')
  } finally {
    URL.revokeObjectURL(url)
  }
}
