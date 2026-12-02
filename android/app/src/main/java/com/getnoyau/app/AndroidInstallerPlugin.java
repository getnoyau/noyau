// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import java.util.Arrays;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;

@CapacitorPlugin(name = "NoyauAndroidInstaller")
public class AndroidInstallerPlugin extends Plugin {
    @PluginMethod public void install(PluginCall call) {
        try {
            String path = call.getString("path", "");
            if (!path.matches("releases/noyau-[a-zA-Z0-9._-]+\\.apk")) {
                call.reject("Fichier APK invalide."); return;
            }
            File base = new File(getContext().getCacheDir(), "releases").getCanonicalFile();
            File file = new File(getContext().getCacheDir(), path).getCanonicalFile();
            if (!base.equals(file.getParentFile()) || !file.isFile()) {
                call.reject("Fichier APK introuvable."); return;
            }
            PackageManager manager = getContext().getPackageManager();
            @SuppressWarnings("deprecation") PackageInfo archive = manager.getPackageArchiveInfo(file.getPath(), PackageManager.GET_SIGNATURES);
            @SuppressWarnings("deprecation") PackageInfo installed = manager.getPackageInfo(getContext().getPackageName(), PackageManager.GET_SIGNATURES);
            if (archive == null || !getContext().getPackageName().equals(archive.packageName) || archive.signatures == null || installed.signatures == null || !Arrays.equals(archive.signatures, installed.signatures)) {
                call.reject("L’APK ne correspond pas à l’application Noyau installée."); return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
                getActivity().startActivity(settings);
                call.reject("Autorisez Noyau à installer des applications, puis relancez la mise à jour.", "INSTALL_PERMISSION"); return;
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Impossible d’ouvrir l’installation Android.", error);
        }
    }
}
