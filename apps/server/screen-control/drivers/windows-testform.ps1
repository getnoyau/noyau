# Throwaway form for the live Windows driver test: writes what it shows to the file given as the first argument.
param([string]$Out)
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$form = New-Object System.Windows.Forms.Form
$form.Text = 'NoyauTestForm'; $form.StartPosition = 'Manual'; $form.Location = '60,60'; $form.Size = '640,420'; $form.TopMost = $true
$box = New-Object System.Windows.Forms.TextBox; $box.Multiline = $true; $box.Location = '20,20'; $box.Size = '560,120'; $box.AccessibleName = 'Notes'
$secret = New-Object System.Windows.Forms.TextBox; $secret.UseSystemPasswordChar = $true; $secret.Location = '20,160'; $secret.Size = '300,24'; $secret.AccessibleName = 'Secret'
$check = New-Object System.Windows.Forms.CheckBox; $check.Text = 'Agree'; $check.Location = '20,200'
$button = New-Object System.Windows.Forms.Button; $button.Text = 'Press me'; $button.Location = '20,240'; $button.Size = '120,32'
$slider = New-Object System.Windows.Forms.TrackBar; $slider.Maximum = 100; $slider.TickFrequency = 10; $slider.Location = '20,290'; $slider.Size = '500,45'; $slider.AccessibleName = 'Slider'
$script:clicks = 0
function Save { [IO.File]::WriteAllText($Out, (@{ notes = $box.Text; secret = $secret.Text; agree = $check.Checked; clicks = $script:clicks; slider = $slider.Value } | ConvertTo-Json -Compress), [Text.Encoding]::UTF8) }
$box.Add_TextChanged({ Save }); $secret.Add_TextChanged({ Save }); $check.Add_CheckedChanged({ Save })
$slider.Add_ValueChanged({ Save })
$button.Add_Click({ $script:clicks++; Save })
$form.Controls.AddRange(@($box, $secret, $check, $button, $slider))
$form.Add_Shown({ $form.Activate(); Save })
[void]$form.ShowDialog()
