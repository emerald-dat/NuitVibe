# Quét pin Bluetooth bằng cmdlet của Windows (độc lập với các tệp .exe). Xuất một dòng JSON.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$battery = '{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2'
$linked = '{83DA6326-97A6-4088-9453-A1923F573B29} 15'
function Prop($id, $key) { try { $p = Get-PnpDeviceProperty -InstanceId $id -KeyName $key; if ($p.Type -ne 'Empty') { $p.Data } } catch {} }
try {
  $nodes = @(Get-PnpDevice -PresentOnly | Where-Object { $_.InstanceId -like 'BTH*' })
  $paired = [ordered]@{}
  foreach ($n in $nodes) {
    if ($n.InstanceId -match '^BTH(ENUM|LE)\\DEV_([0-9A-F]{12})') {
      $mac = $Matches[2].ToUpper()
      $paired[$mac] = @{ mac = $mac; name = [string]$n.FriendlyName; connected = ((Prop $n.InstanceId $linked) -ne $false); capacity = $null }
    }
  }
  foreach ($n in $nodes) {
    if ($n.InstanceId -match '(?:DEV_|&|_)([0-9A-F]{12})(?:\\|_C[0-9A-F]+$)') {
      $mac = $Matches[1].ToUpper()
      if ($paired.Contains($mac) -and $null -eq $paired[$mac].capacity) {
        $level = Prop $n.InstanceId $battery
        if ($null -ne $level -and [int]$level -le 100) { $paired[$mac].capacity = [int]$level }
      }
    }
  }
  ConvertTo-Json -Compress -Depth 4 @{ ok = $true; nodes = $nodes.Count; paired = @($paired.Values) }
} catch {
  ConvertTo-Json -Compress @{ ok = $false; error = [string]$_.Exception.Message }
}
