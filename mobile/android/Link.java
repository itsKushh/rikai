package app.rikai.remote;

import java.io.*;
import java.net.*;
import java.security.*;
import java.security.cert.*;
import java.util.concurrent.*;
import javax.net.ssl.*;
import org.json.JSONObject;

final class Link implements Runnable {

  private final Main owner;
  private final JSONObject peer;
  private volatile SSLSocket socket;
  private volatile boolean closed = false;
  private final ArrayBlockingQueue<String> queue = new ArrayBlockingQueue<>(96);

  Link(Main owner, JSONObject peer) {
    this.owner = owner;
    this.peer = peer;
  }

  void stop() {
    closed = true;
    queue.clear();
    try {
      if (socket != null) socket.close();
    } catch (IOException ignored) {}
  }

  void send(String packet) {
    if (!closed && !queue.offer(packet)) stop();
  }

  private static String fingerprint(
    X509Certificate certificate
  ) throws Exception {
    byte[] digest = MessageDigest.getInstance("SHA-256").digest(
      certificate.getEncoded()
    );
    StringBuilder builder = new StringBuilder();
    for (byte b : digest) builder.append(String.format("%02x", b & 255));
    return builder.toString();
  }

  private void writeLoop(OutputStream out) {
    try {
      while (!closed) {
        String msg = queue.poll(1, TimeUnit.SECONDS);
        if (msg != null) {
          out.write((msg + "\n").getBytes("UTF-8"));
          out.flush();
        }
      }
    } catch (Exception e) {
      stop();
    }
  }

  public void run() {
    try {
      String pin = peer.getString("pin");
      if (!pin.matches("[a-f0-9]{24}|[a-f0-9]{64}")) throw new IOException();
      String host = peer.getString("host");
      if (!host.matches("[0-9.]{7,15}")) throw new IOException();
      InetAddress ip = InetAddress.getByName(host);
      if (
        !(ip instanceof Inet4Address) || !ip.isSiteLocalAddress()
      ) throw new IOException();
      X509TrustManager trust = new X509TrustManager() {
        public X509Certificate[] getAcceptedIssuers() {
          return new X509Certificate[0];
        }

        public void checkClientTrusted(
          X509Certificate[] chain,
          String type
        ) throws CertificateException {
          throw new CertificateException();
        }

        public void checkServerTrusted(
          X509Certificate[] chain,
          String type
        ) throws CertificateException {
          try {
            if (
              chain.length == 1 && fingerprint(chain[0]).startsWith(pin)
            ) return;
          } catch (Exception ignored) {}
          throw new CertificateException();
        }
      };
      SSLContext tls = SSLContext.getInstance("TLS");
      tls.init(null, new TrustManager[] { trust }, null);
      socket = (SSLSocket) tls.getSocketFactory().createSocket();
      if (closed) return;
      socket.setEnabledProtocols(new String[] { "TLSv1.3" });
      socket.connect(new InetSocketAddress(ip, 43827), 3500);
      socket.setTcpNoDelay(true);
      socket.setSoTimeout(5000);
      socket.startHandshake();
      String full = fingerprint(
        (X509Certificate) socket.getSession().getPeerCertificates()[0]
      );
      if (!full.startsWith(pin) || closed) return;
      JSONObject hello = new JSONObject()
        .put("version", 1)
        .put("codec", "jpeg")
        .put("platform", "Android")
        .put("name", peer.getString("name"))
        .put("secret", peer.getString("secret"));
      OutputStream out = socket.getOutputStream();
      out.write((hello + "\n").getBytes("UTF-8"));
      out.flush();
      socket.setSoTimeout(50000);
      new Thread(() -> writeLoop(out), "rikai-send").start();
      InputStream in = socket.getInputStream();
      ByteArrayOutputStream line = new ByteArrayOutputStream();
      byte[] buf = new byte[32768];
      while (!closed) {
        int n = in.read(buf);
        if (n < 0) break;
        int start = 0;
        for (int i = 0; i < n; i++) if (buf[i] == 10) {
          line.write(buf, start, i - start);
          start = i + 1;
          JSONObject event = new JSONObject(line.toString("UTF-8"));
          line.reset();
          if ("connected".equals(event.getString("event"))) {
            socket.setSoTimeout(8000);
            peer.put("pin", full);
            if (!event.isNull("token")) peer.put(
              "secret",
              event.getString("token")
            );
            event.remove("token");
            owner.persist(this, peer);
          }
          owner.event(this, event);
        }
        line.write(buf, start, n - start);
        if (line.size() > 4000000) throw new IOException();
      }
    } catch (Exception ignored) {
    } finally {
      stop();
      owner.ended(this);
    }
  }
}
