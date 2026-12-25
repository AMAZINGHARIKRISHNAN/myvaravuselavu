// Hands a file made on the phone to the browser's downloads.
//
// The link is in the page before the click and the address is freed a beat
// after it: a detached link is ignored by Firefox, and freeing in the same
// tick cancels the download on iOS Safari.
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  setTimeout(() => {
    URL.revokeObjectURL(url)
    a.remove()
  }, 1000)
}
