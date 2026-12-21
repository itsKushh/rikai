package app.rikai.remote;

import android.content.*;
import android.security.keystore.*;
import android.util.Base64;
import java.security.KeyStore;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

final class Vault {

  private static final String ALIAS = "rikai.peer.v1";
  private final SharedPreferences data;

  Vault(Context context) {
    data = context.getSharedPreferences("peer", 0);
  }

  private SecretKey key() throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(
      ALIAS,
      null
    );
    KeyGenerator g = KeyGenerator.getInstance("AES", "AndroidKeyStore");
    g.init(
      new KeyGenParameterSpec.Builder(
        ALIAS,
        KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
      )
        .setBlockModes("GCM")
        .setEncryptionPaddings("NoPadding")
        .build()
    );
    return g.generateKey();
  }

  void save(JSONObject peer) throws Exception {
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.ENCRYPT_MODE, key());
    byte[] sealed = c.doFinal(peer.toString().getBytes("UTF-8"));
    if (
      !data
        .edit()
        .putString("iv", Base64.encodeToString(c.getIV(), 2))
        .putString("value", Base64.encodeToString(sealed, 2))
        .commit()
    ) throw new java.io.IOException();
  }

  JSONObject load() throws Exception {
    if (!data.contains("value")) return null;
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(
      Cipher.DECRYPT_MODE,
      key(),
      new GCMParameterSpec(128, Base64.decode(data.getString("iv", ""), 2))
    );
    return new JSONObject(
      new String(
        c.doFinal(Base64.decode(data.getString("value", ""), 2)),
        "UTF-8"
      )
    );
  }

  void forget() {
    data.edit().clear().commit();
  }
}
