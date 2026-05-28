param(
  [string]$Python = "C:\Users\gabri\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe",
  [string]$TorchIndexUrl = "https://download.pytorch.org/whl/cu126",
  [switch]$CpuTorch
)

$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
$ThirdParty = Join-Path $Root "third_party"
$Models = Join-Path $Root "models"
$Venv = Join-Path $Root ".venv-portion"
$Sam2Repo = Join-Path $ThirdParty "sam2"
$DepthRepo = Join-Path $ThirdParty "Depth-Anything-V2"
$Sam2Ckpt = Join-Path $Models "sam2\sam2.1_hiera_tiny.pt"
$DaCkpt = Join-Path $Models "depth-anything-v2\depth_anything_v2_metric_hypersim_vits.pth"

New-Item -ItemType Directory -Force -Path $ThirdParty | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path $Sam2Ckpt) | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path $DaCkpt) | Out-Null

if (!(Test-Path $Venv)) {
  & $Python -m venv $Venv
}

$VenvPython = Join-Path $Venv "Scripts\python.exe"
& $VenvPython -m pip install --upgrade pip setuptools wheel

if ($CpuTorch) {
  & $VenvPython -m pip install torch torchvision
} else {
  & $VenvPython -m pip install torch torchvision --index-url $TorchIndexUrl
}

& $VenvPython -m pip install opencv-python pillow numpy matplotlib hydra-core iopath tqdm

if (!(Test-Path $Sam2Repo)) {
  git clone https://github.com/facebookresearch/sam2.git $Sam2Repo
}

if (!(Test-Path $DepthRepo)) {
  git clone https://github.com/DepthAnything/Depth-Anything-V2.git $DepthRepo
}

$env:SAM2_BUILD_CUDA = "0"
& $VenvPython -m pip install -e $Sam2Repo
if (Test-Path (Join-Path $DepthRepo "requirements.txt")) {
  & $VenvPython -m pip install -r (Join-Path $DepthRepo "requirements.txt")
}
if (Test-Path (Join-Path $DepthRepo "metric_depth\requirements.txt")) {
  & $VenvPython -m pip install -r (Join-Path $DepthRepo "metric_depth\requirements.txt")
}

if (!(Test-Path $Sam2Ckpt)) {
  curl.exe -L "https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_tiny.pt" -o $Sam2Ckpt
}

if (!(Test-Path $DaCkpt)) {
  curl.exe -L "https://huggingface.co/depth-anything/Depth-Anything-V2-Metric-Hypersim-Small/resolve/main/depth_anything_v2_metric_hypersim_vits.pth?download=true" -o $DaCkpt
}

$envLines = @(
  "",
  "# Portion vision local models",
  "PORTION_VISION_PROVIDER=local_sam2_depth_anything_v2",
  "PORTION_PYTHON_PATH=$VenvPython",
  "PORTION_SAM2_REPO=$Sam2Repo",
  "PORTION_DA_V2_REPO=$DepthRepo",
  "SAM2_CHECKPOINT=$Sam2Ckpt",
  "SAM2_MODEL_CFG=configs/sam2.1/sam2.1_hiera_t.yaml",
  "DA_V2_CHECKPOINT=$DaCkpt",
  "DA_V2_ENCODER=vits",
  "DA_V2_MAX_DEPTH=20"
)

$EnvPath = Join-Path $Root ".env"
$existing = if (Test-Path $EnvPath) { Get-Content $EnvPath } else { @() }
$filtered = $existing | Where-Object {
  $_ -notmatch "^(PORTION_VISION_PROVIDER|PORTION_PYTHON_PATH|PORTION_SAM2_REPO|PORTION_DA_V2_REPO|SAM2_CHECKPOINT|SAM2_MODEL_CFG|DA_V2_CHECKPOINT|DA_V2_ENCODER|DA_V2_MAX_DEPTH)="
}
$filtered + $envLines | Set-Content $EnvPath

& $VenvPython -c "import torch, cv2, sam2; from depth_anything_v2.dpt import DepthAnythingV2; print({'torch': torch.__version__, 'cuda': torch.cuda.is_available(), 'cv2': cv2.__version__})"

Write-Host "Portion vision setup complete."
