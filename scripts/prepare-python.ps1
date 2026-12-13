# Prepare only the embedded release runtime. Do not copy the developer's Python installation.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $root 'runtime'
$pythonDir = Join-Path $runtime 'python'
$archive = Join-Path $runtime 'python-3.12.10-embed-amd64.zip'
if (Test-Path -LiteralPath $pythonDir) { throw 'runtime/python already exists. Prepare in a clean checkout.' }
New-Item -ItemType Directory -Force -Path $runtime | Out-Null
Invoke-WebRequest -Uri 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip' -OutFile $archive
if ((Get-FileHash -LiteralPath $archive).Hash -ne '4ACBED6DD1C744B0376E3B1CF57CE906F9DC9E95E68824584C8099A63025A3C3') {
    throw 'Embedded Python checksum mismatch'
}
Expand-Archive -LiteralPath $archive -DestinationPath $pythonDir
$requirements = Join-Path $runtime 'requirements.txt'
@'
cffi==2.1.1 --hash=sha256:f53e442b08449d42821fa4a4fba000095af9f62742a500f978a9f557ec44339a
cryptography==44.0.3 --hash=sha256:5d186f32e52e66994dce4f766884bcb9c68b8da62d61d9d215bfe5fb56d21334
pycparser==3.12 --hash=sha256:a076f3f489b39b43ed13563a1dafe42447445bec2e294154ec5c57fcdda4c85e
'@ | Set-Content -Encoding ascii -LiteralPath $requirements
python -m pip install --require-hashes --only-binary=:all: --platform win_amd64 --python-version 3.12 --implementation cp --target $pythonDir -r $requirements
if ($LASTEXITCODE) { throw 'Could not install reader dependencies' }
