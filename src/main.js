import './style.css'
import Cropper from 'cropperjs'
import 'cropperjs/dist/cropper.css'

let cropper
let cleanCroppedImage = null
let startPoint = null
let endPoint = null
let inputMode = 'start'
let solutionPath = null
let cursorCell = { c: 0, r: 0 }

const imageInput = document.getElementById('imageInput')
const uploadBox = document.getElementById('uploadBox')
const imageToCrop = document.getElementById('imageToCrop')
const stepUpload = document.getElementById('stepUpload')
const stepCrop = document.getElementById('stepCrop')
const stepSolve = document.getElementById('stepSolve')
const stepNav = {
  upload: document.getElementById('stepNavUpload'),
  crop: document.getElementById('stepNavCrop'),
  solve: document.getElementById('stepNavSolve'),
}
const resultCanvas = document.getElementById('resultCanvas')
const btnCrop = document.getElementById('btnCrop')
const btnChooseAnother = document.getElementById('btnChooseAnother')
const btnProcess = document.getElementById('btnProcess')
const btnRestart = document.getElementById('btnRestart')
const solveButtonLabel = document.querySelector('.solve-button-label')
const instructionText = document.getElementById('instructionText')
const inputCols = document.getElementById('inputCols')
const inputRows = document.getElementById('inputRows')
const modeStartBtn = document.getElementById('modeStart')
const modeEndBtn = document.getElementById('modeEnd')
const appMessage = document.getElementById('appMessage')

imageInput.addEventListener('change', (event) => {
  const [file] = event.target.files
  if (file) loadImage(file)
})

uploadBox.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    imageInput.click()
  }
})

for (const eventName of ['dragenter', 'dragover']) {
  uploadBox.addEventListener(eventName, (event) => {
    event.preventDefault()
    uploadBox.classList.add('is-dragging')
  })
}

for (const eventName of ['dragleave', 'drop']) {
  uploadBox.addEventListener(eventName, (event) => {
    event.preventDefault()
    uploadBox.classList.remove('is-dragging')
  })
}

uploadBox.addEventListener('drop', (event) => {
  const [file] = event.dataTransfer.files
  if (file) loadImage(file)
})

btnChooseAnother.addEventListener('click', () => imageInput.click())
btnCrop.addEventListener('click', cropImage)
btnRestart.addEventListener('click', resetApp)
inputCols.addEventListener('input', updateGrid)
inputRows.addEventListener('input', updateGrid)
modeStartBtn.addEventListener('click', () => setMode('start'))
modeEndBtn.addEventListener('click', () => setMode('end'))

resultCanvas.addEventListener('click', (event) => {
  if (!cleanCroppedImage) return

  const dimensions = getGridDimensions()
  if (!dimensions) return

  const rect = resultCanvas.getBoundingClientRect()
  const x = (event.clientX - rect.left) * (resultCanvas.width / rect.width)
  const y = (event.clientY - rect.top) * (resultCanvas.height / rect.height)
  cursorCell = {
    c: Math.min(dimensions.cols - 1, Math.floor(x / dimensions.cellW)),
    r: Math.min(dimensions.rows - 1, Math.floor(y / dimensions.cellH)),
  }
  placePoint(cursorCell)
  resultCanvas.focus()
})

resultCanvas.addEventListener('keydown', (event) => {
  const dimensions = getGridDimensions()
  if (!dimensions) return

  const directions = {
    ArrowUp: { c: 0, r: -1 },
    ArrowDown: { c: 0, r: 1 },
    ArrowLeft: { c: -1, r: 0 },
    ArrowRight: { c: 1, r: 0 },
  }
  const direction = directions[event.key]
  if (direction) {
    event.preventDefault()
    cursorCell = {
      c: Math.max(0, Math.min(dimensions.cols - 1, cursorCell.c + direction.c)),
      r: Math.max(0, Math.min(dimensions.rows - 1, cursorCell.r + direction.r)),
    }
    updateUI()
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    placePoint(cursorCell)
  }
})

resultCanvas.addEventListener('focus', updateUI)
resultCanvas.addEventListener('blur', updateUI)

btnProcess.addEventListener('click', () => {
  if (!startPoint || !endPoint || !cleanCroppedImage || btnProcess.disabled) return

  btnProcess.disabled = true
  btnProcess.setAttribute('aria-busy', 'true')
  solveButtonLabel.textContent = 'Mencari jalur…'
  instructionText.className = 'instruction'
  instructionText.textContent = 'Sedang memeriksa kemungkinan jalur.'

  window.setTimeout(() => {
    const dimensions = getGridDimensions()
    if (!dimensions) {
      finishSolving()
      updateUI()
      return
    }

    const { cols, rows, cellW, cellH } = dimensions
    const startNode = {
      c: Math.floor(startPoint.x / cellW),
      r: Math.floor(startPoint.y / cellH),
    }
    const endNode = {
      c: Math.floor(endPoint.x / cellW),
      r: Math.floor(endPoint.y / cellH),
    }
    const threshold = calculateThreshold(cleanCroppedImage.data)
    const grid = buildGrid(cleanCroppedImage.data, resultCanvas.width, rows, cols, cellW, cellH, threshold, startNode, endNode)

    solutionPath = solveOneLine(grid, startNode, endNode, rows, cols)
    finishSolving()

    if (solutionPath) {
      instructionText.className = 'instruction success'
      instructionText.textContent = `Jalur ditemukan — ${solutionPath.length} kotak terhubung.`
      updateUI()
    } else {
      instructionText.className = 'instruction error'
      instructionText.textContent = 'Jalur tidak ditemukan. Periksa ukuran kisi dan posisi titik, lalu coba lagi.'
    }
  }, 30)
})

function loadImage(file) {
  clearMessage()
  if (!file.type.startsWith('image/')) {
    showMessage('Pilih file gambar dengan format yang didukung, seperti PNG, JPG, atau WEBP.')
    imageInput.value = ''
    return
  }

  const reader = new FileReader()
  reader.onerror = () => showMessage('Gambar tidak dapat dibaca. Coba pilih file lain.')
  reader.onload = () => {
    if (typeof reader.result !== 'string') {
      showMessage('Gambar tidak dapat dibuka. Coba pilih file lain.')
      return
    }
    if (cropper) cropper.destroy()
    imageToCrop.onload = () => {
      cropper = new Cropper(imageToCrop, {
        viewMode: 1,
        autoCropArea: 0.9,
        dragMode: 'move',
        responsive: true,
        movable: true,
      })
      showStep('crop')
    }
    imageToCrop.onerror = () => showMessage('Gambar tidak dapat dibuka. Coba pilih file lain.')
    imageToCrop.src = reader.result
  }
  reader.readAsDataURL(file)
  imageInput.value = ''
}

function cropImage() {
  clearMessage()
  if (!cropper) {
    showMessage('Gambar belum siap dipotong. Pilih gambar lain untuk mencoba kembali.')
    return
  }

  const croppedCanvas = cropper.getCroppedCanvas()
  if (!croppedCanvas || !croppedCanvas.width || !croppedCanvas.height) {
    showMessage('Area gambar tidak dapat dipotong. Atur ulang area atau pilih gambar lain.')
    return
  }

  resultCanvas.width = croppedCanvas.width
  resultCanvas.height = croppedCanvas.height
  const context = resultCanvas.getContext('2d')
  context.drawImage(croppedCanvas, 0, 0)
  cleanCroppedImage = context.getImageData(0, 0, resultCanvas.width, resultCanvas.height)

  startPoint = null
  endPoint = null
  solutionPath = null
  cursorCell = { c: 0, r: 0 }

  const threshold = calculateThreshold(cleanCroppedImage.data)
  const detectedCols = scanProfile(cleanCroppedImage.data, resultCanvas.width, resultCanvas.height, 'horizontal', threshold)
  const detectedRows = scanProfile(cleanCroppedImage.data, resultCanvas.width, resultCanvas.height, 'vertical', threshold)
  inputCols.value = detectedCols > 1 ? detectedCols : 5
  inputRows.value = detectedRows > 1 ? detectedRows : 6

  if (cropper) {
    cropper.destroy()
    cropper = null
  }
  showStep('solve')
  setMode('start')
  updateUI()
}

function updateGrid() {
  solutionPath = null
  updateUI()
}

function showStep(activeStep) {
  stepUpload.hidden = activeStep !== 'upload'
  stepCrop.hidden = activeStep !== 'crop'
  stepSolve.hidden = activeStep !== 'solve'
  for (const [name, element] of Object.entries(stepNav)) {
    const active = name === activeStep
    const completed = ['upload', 'crop', 'solve'].indexOf(name) < ['upload', 'crop', 'solve'].indexOf(activeStep)
    element.classList.toggle('active', active)
    element.classList.toggle('complete', completed)
    if (active) element.setAttribute('aria-current', 'step')
    else element.removeAttribute('aria-current')
  }
}

function setMode(mode) {
  const modeChanged = inputMode !== mode
  if (modeChanged) solutionPath = null
  inputMode = mode
  modeStartBtn.classList.toggle('active', mode === 'start')
  modeStartBtn.setAttribute('aria-pressed', String(mode === 'start'))
  modeEndBtn.classList.toggle('active', mode === 'end')
  modeEndBtn.setAttribute('aria-pressed', String(mode === 'end'))
  updateUI()
  if (modeChanged && startPoint && endPoint) {
    instructionText.textContent = mode === 'start'
      ? 'Titik awal aktif. Pilih kotak untuk memindahkan titik awal.'
      : 'Titik akhir aktif. Pilih kotak untuk memindahkan titik akhir.'
  }
}

function placePoint(cell) {
  const dimensions = getGridDimensions()
  if (!dimensions || !cleanCroppedImage) return

  solutionPath = null
  const point = {
    x: (cell.c + 0.5) * dimensions.cellW,
    y: (cell.r + 0.5) * dimensions.cellH,
  }
  if (inputMode === 'start') {
    startPoint = point
    setMode('end')
  } else {
    endPoint = point
  }
  updateUI()
}

function getGridDimensions() {
  const cols = Number(inputCols.value)
  const rows = Number(inputRows.value)
  const valid = Number.isSafeInteger(cols) && Number.isSafeInteger(rows)
    && cols >= 1 && rows >= 1
    && cols <= resultCanvas.width && rows <= resultCanvas.height

  inputCols.setAttribute('aria-invalid', String(!valid))
  inputRows.setAttribute('aria-invalid', String(!valid))
  if (!valid) return null

  return {
    cols,
    rows,
    cellW: resultCanvas.width / cols,
    cellH: resultCanvas.height / rows,
  }
}

function updateUI() {
  if (!cleanCroppedImage) return
  const context = resultCanvas.getContext('2d')
  const dimensions = getGridDimensions()
  context.putImageData(cleanCroppedImage, 0, 0)

  if (!dimensions) {
    btnProcess.disabled = true
    instructionText.className = 'instruction error'
    instructionText.textContent = 'Masukkan jumlah baris dan kolom yang valid, tidak melebihi ukuran gambar.'
    return
  }

  const { cols, rows, cellW, cellH } = dimensions
  context.strokeStyle = 'rgba(255, 255, 255, 0.62)'
  context.lineWidth = Math.max(1, Math.min(cellW, cellH) * 0.012)
  for (let r = 0; r <= rows; r++) {
    context.beginPath()
    context.moveTo(0, r * cellH)
    context.lineTo(resultCanvas.width, r * cellH)
    context.stroke()
  }
  for (let c = 0; c <= cols; c++) {
    context.beginPath()
    context.moveTo(c * cellW, 0)
    context.lineTo(c * cellW, resultCanvas.height)
    context.stroke()
  }

  if (resultCanvas.matches(':focus')) {
    context.save()
    context.strokeStyle = '#238263'
    context.lineWidth = Math.max(2, Math.min(cellW, cellH) * 0.035)
    context.setLineDash([6, 4])
    context.strokeRect(cursorCell.c * cellW + 2, cursorCell.r * cellH + 2, Math.max(1, cellW - 4), Math.max(1, cellH - 4))
    context.restore()
  }

  drawPoint(context, startPoint, '#279263', cellW, cellH)
  drawPoint(context, endPoint, '#db6259', cellW, cellH)

  if (solutionPath) drawPath(context, solutionPath, cellW, cellH)

  btnProcess.disabled = !(startPoint && endPoint)
  if (!solutionPath) {
    instructionText.className = 'instruction'
    instructionText.textContent = startPoint && endPoint
      ? 'Kedua titik sudah ditandai. Siap mencari jalur.'
      : inputMode === 'start'
        ? 'Pilih kotak untuk titik awal (hijau).'
        : 'Pilih kotak untuk titik akhir (merah).'
  }
}

function drawPoint(context, point, color, cellW, cellH) {
  if (!point) return
  const radius = Math.max(5, Math.min(cellW, cellH) * 0.22)
  context.fillStyle = color
  context.beginPath()
  context.arc(point.x, point.y, radius, 0, Math.PI * 2)
  context.fill()
  context.strokeStyle = '#fff'
  context.lineWidth = Math.max(2, radius * 0.2)
  context.stroke()
}

function buildGrid(data, width, rows, cols, cellW, cellH, threshold, startNode, endNode) {
  const grid = []
  for (let r = 0; r < rows; r++) {
    const row = []
    for (let c = 0; c < cols; c++) {
      const x = Math.min(width - 1, Math.floor((c + 0.5) * cellW))
      const y = Math.floor((r + 0.5) * cellH)
      const index = (y * width + x) * 4
      const brightness = (data[index] + data[index + 1] + data[index + 2]) / 3
      const isEndpoint = (r === startNode.r && c === startNode.c) || (r === endNode.r && c === endNode.c)
      row.push(isEndpoint || brightness > threshold ? 1 : 0)
    }
    grid.push(row)
  }
  return grid
}

function finishSolving() {
  btnProcess.removeAttribute('aria-busy')
  solveButtonLabel.textContent = 'Temukan jalur'
  btnProcess.disabled = !(startPoint && endPoint)
}

function resetApp() {
  if (cropper) {
    cropper.destroy()
    cropper = null
  }
  imageToCrop.removeAttribute('src')
  imageInput.value = ''
  resultCanvas.width = 0
  resultCanvas.height = 0
  cleanCroppedImage = null
  startPoint = null
  endPoint = null
  solutionPath = null
  cursorCell = { c: 0, r: 0 }
  inputCols.value = '5'
  inputRows.value = '6'
  finishSolving()
  clearMessage()
  showStep('upload')
}

function showMessage(message) {
  appMessage.textContent = message
  appMessage.hidden = false
}

function clearMessage() {
  appMessage.textContent = ''
  appMessage.hidden = true
}

function calculateThreshold(data) {
  let sum = 0
  let count = 0
  for (let i = 0; i < data.length; i += 400) {
    sum += (data[i] + data[i + 1] + data[i + 2]) / 3
    count++
  }
  return (sum / count) + 10
}

function scanProfile(data, width, height, mode, threshold) {
  const limitMain = mode === 'horizontal' ? width : height
  const limitCross = mode === 'horizontal' ? height : width
  const histogram = new Array(limitMain).fill(0)
  const checks = [0.25, 0.5, 0.75]

  for (let i = 0; i < limitMain; i++) {
    let isBright = false
    for (const ratio of checks) {
      const x = mode === 'horizontal' ? i : Math.floor(limitCross * ratio)
      const y = mode === 'horizontal' ? Math.floor(limitCross * ratio) : i
      const index = (y * width + x) * 4
      if ((data[index] + data[index + 1] + data[index + 2]) / 3 > threshold) {
        isBright = true
        break
      }
    }
    if (isBright) histogram[i] = 1
  }

  let segments = 0
  let inSegment = false
  for (const pixel of histogram) {
    if (pixel === 1 && !inSegment) {
      segments++
      inSegment = true
    } else if (pixel === 0) {
      inSegment = false
    }
  }
  return segments
}

function solveOneLine(grid, start, end, rows, cols) {
  let total = 0
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (grid[r][c] === 1) total++
    }
  }

  function backtrack(r, c, count, path) {
    path.push({ r, c })
    if (r === end.r && c === end.c && count === total) return path
    grid[r][c] = 0

    const moves = [{ dr: -1, dc: 0 }, { dr: 1, dc: 0 }, { dr: 0, dc: -1 }, { dr: 0, dc: 1 }]
    for (const move of moves) {
      const nextRow = r + move.dr
      const nextCol = c + move.dc
      if (nextRow >= 0 && nextRow < rows && nextCol >= 0 && nextCol < cols && grid[nextRow][nextCol] === 1) {
        if (backtrack(nextRow, nextCol, count + 1, path)) return path
      }
    }
    grid[r][c] = 1
    path.pop()
    return null
  }
  return backtrack(start.r, start.c, 1, [])
}

function drawPath(context, path, cellW, cellH) {
  context.save()
  context.lineWidth = Math.max(3, Math.min(cellW, cellH) * 0.12)
  context.strokeStyle = '#238263'
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.shadowBlur = Math.min(cellW, cellH) * 0.16
  context.shadowColor = 'rgba(35, 130, 99, 0.45)'
  context.beginPath()
  context.moveTo((path[0].c + 0.5) * cellW, (path[0].r + 0.5) * cellH)
  for (let i = 1; i < path.length; i++) {
    context.lineTo((path[i].c + 0.5) * cellW, (path[i].r + 0.5) * cellH)
  }
  context.stroke()
  context.restore()
}
