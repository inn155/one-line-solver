import './style.css'
import Cropper from 'cropperjs'
import 'cropperjs/dist/cropper.css'
import { detectGrid, getGridGeometry, imageThreshold, nearestCenterIndex } from './grid-detection.js'

let cropper
let cleanCroppedImage = null
let detectedGrid = null
let startCell = null
let endCell = null
let gridDetectionFailed = false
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
    c: nearestCenterIndex(dimensions.geometry.xCenters, x),
    r: nearestCenterIndex(dimensions.geometry.yCenters, y),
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
  if (!startCell || !endCell || !cleanCroppedImage || btnProcess.disabled) return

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

    const { cols, rows, geometry } = dimensions
    const startNode = clampCell(startCell, cols, rows)
    const endNode = clampCell(endCell, cols, rows)
    const threshold = imageThreshold(cleanCroppedImage.data, resultCanvas.width, resultCanvas.height)
    const grid = buildGrid(
      cleanCroppedImage.data,
      resultCanvas.width,
      resultCanvas.height,
      geometry,
      threshold,
      detectedGrid?.cellPolarity ?? 'bright',
      startNode,
      endNode,
    )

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

  detectedGrid = detectGrid(cleanCroppedImage.data, resultCanvas.width, resultCanvas.height)
  startCell = null
  endCell = null
  gridDetectionFailed = !detectedGrid
  solutionPath = null
  cursorCell = { c: 0, r: 0 }

  inputCols.value = detectedGrid ? String(detectedGrid.cols) : ''
  inputRows.value = detectedGrid ? String(detectedGrid.rows) : ''

  if (cropper) {
    cropper.destroy()
    cropper = null
  }
  showStep('solve')
  setMode('start')
  updateUI()
  if (gridDetectionFailed) {
    instructionText.className = 'instruction error'
    instructionText.textContent = 'Ukuran kisi tidak terdeteksi dengan yakin. Masukkan jumlah kolom dan baris untuk melanjutkan.'
  }
}

function updateGrid() {
  solutionPath = null
  const dimensions = getGridDimensions()
  if (dimensions) {
    startCell = clampCell(startCell, dimensions.cols, dimensions.rows)
    endCell = clampCell(endCell, dimensions.cols, dimensions.rows)
  }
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
  if (modeChanged && startCell && endCell) {
    instructionText.textContent = mode === 'start'
      ? 'Titik awal aktif. Pilih kotak untuk memindahkan titik awal.'
      : 'Titik akhir aktif. Pilih kotak untuk memindahkan titik akhir.'
  }
}

function placePoint(cell) {
  const dimensions = getGridDimensions()
  if (!dimensions || !cleanCroppedImage) return

  solutionPath = null
  if (inputMode === 'start') {
    startCell = { c: cell.c, r: cell.r }
    setMode('end')
  } else {
    endCell = { c: cell.c, r: cell.r }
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
    geometry: getGridGeometry(resultCanvas.width, resultCanvas.height, detectedGrid, cols, rows),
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
    instructionText.textContent = gridDetectionFailed
      ? 'Ukuran kisi tidak terdeteksi dengan yakin. Masukkan jumlah kolom dan baris untuk melanjutkan.'
      : 'Masukkan jumlah baris dan kolom yang valid, tidak melebihi ukuran gambar.'
    return
  }

  const { cols, rows, geometry } = dimensions
  cursorCell = clampCell(cursorCell, cols, rows)
  context.strokeStyle = 'rgba(255, 255, 255, 0.62)'
  context.lineWidth = Math.max(1, Math.min(...geometry.cellWidths, ...geometry.cellHeights) * 0.012)
  for (const y of geometry.yBounds) {
    context.beginPath()
    context.moveTo(0, y)
    context.lineTo(resultCanvas.width, y)
    context.stroke()
  }
  for (const x of geometry.xBounds) {
    context.beginPath()
    context.moveTo(x, 0)
    context.lineTo(x, resultCanvas.height)
    context.stroke()
  }

  if (resultCanvas.matches(':focus')) {
    context.save()
    context.strokeStyle = '#238263'
    const cursorWidth = geometry.cellWidths[cursorCell.c]
    const cursorHeight = geometry.cellHeights[cursorCell.r]
    context.lineWidth = Math.max(2, Math.min(cursorWidth, cursorHeight) * 0.035)
    context.setLineDash([6, 4])
    context.strokeRect(
      geometry.xBounds[cursorCell.c] + 2,
      geometry.yBounds[cursorCell.r] + 2,
      Math.max(1, cursorWidth - 4),
      Math.max(1, cursorHeight - 4),
    )
    context.restore()
  }

  if (startCell) drawCellPoint(context, startCell, '#279263', geometry)
  if (endCell) drawCellPoint(context, endCell, '#db6259', geometry)

  if (solutionPath) drawPath(context, solutionPath, geometry)

  btnProcess.disabled = !(startCell && endCell)
  if (!solutionPath) {
    instructionText.className = 'instruction'
    instructionText.textContent = startCell && endCell
      ? 'Kedua titik sudah ditandai. Siap mencari jalur.'
      : inputMode === 'start'
        ? 'Pilih kotak untuk titik awal (hijau).'
        : 'Pilih kotak untuk titik akhir (merah).'
  }
}

function drawCellPoint(context, cell, color, geometry) {
  const centerX = geometry.xCenters[cell.c]
  const centerY = geometry.yCenters[cell.r]
  const cellW = geometry.cellWidths[cell.c]
  const cellH = geometry.cellHeights[cell.r]
  const radius = Math.max(5, Math.min(cellW, cellH) * 0.22)
  context.fillStyle = color
  context.beginPath()
  context.arc(centerX, centerY, radius, 0, Math.PI * 2)
  context.fill()
  context.strokeStyle = '#fff'
  context.lineWidth = Math.max(2, radius * 0.2)
  context.stroke()
}

function clampCell(cell, cols, rows) {
  if (!cell) return null
  return {
    c: Math.max(0, Math.min(cols - 1, cell.c)),
    r: Math.max(0, Math.min(rows - 1, cell.r)),
  }
}

function buildGrid(data, width, height, geometry, threshold, polarity, startNode, endNode) {
  const { rows, cols, xCenters, yCenters, cellWidths, cellHeights } = geometry
  const grid = []
  for (let r = 0; r < rows; r++) {
    const row = []
    for (let c = 0; c < cols; c++) {
      const brightness = sampleCellBrightness(
        data,
        width,
        height,
        xCenters[c],
        yCenters[r],
        cellWidths[c],
        cellHeights[r],
      )
      const isEndpoint = (r === startNode.r && c === startNode.c) || (r === endNode.r && c === endNode.c)
      const isCell = polarity === 'bright' ? brightness > threshold : brightness <= threshold
      row.push(isEndpoint || isCell ? 1 : 0)
    }
    grid.push(row)
  }
  return grid
}

function sampleCellBrightness(data, width, height, centerX, centerY, cellWidth, cellHeight) {
  const radius = Math.min(3, Math.floor(Math.min(cellWidth, cellHeight) * 0.08))
  const values = []
  for (let y = Math.max(0, Math.floor(centerY) - radius); y <= Math.min(height - 1, Math.floor(centerY) + radius); y++) {
    for (let x = Math.max(0, Math.floor(centerX) - radius); x <= Math.min(width - 1, Math.floor(centerX) + radius); x++) {
      const index = (y * width + x) * 4
      values.push(Math.round(data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114))
    }
  }
  values.sort((a, b) => a - b)
  return values[Math.floor(values.length / 2)]
}

function finishSolving() {
  btnProcess.removeAttribute('aria-busy')
  solveButtonLabel.textContent = 'Temukan jalur'
  btnProcess.disabled = !(startCell && endCell)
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
  detectedGrid = null
  startCell = null
  endCell = null
  gridDetectionFailed = false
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

function drawPath(context, path, geometry) {
  const smallestCell = Math.min(...geometry.cellWidths, ...geometry.cellHeights)
  context.save()
  context.lineWidth = Math.max(3, smallestCell * 0.12)
  context.strokeStyle = '#238263'
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.shadowBlur = smallestCell * 0.16
  context.shadowColor = 'rgba(35, 130, 99, 0.45)'
  context.beginPath()
  context.moveTo(geometry.xCenters[path[0].c], geometry.yCenters[path[0].r])
  for (let i = 1; i < path.length; i++) {
    context.lineTo(geometry.xCenters[path[i].c], geometry.yCenters[path[i].r])
  }
  context.stroke()
  context.restore()
}
