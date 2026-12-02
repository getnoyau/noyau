class Noyau < Formula
  desc "Open-source self-hosted control plane for AI coding agents"
  homepage "https://getnoyau.com"
  url "https://github.com/getnoyau/noyau/archive/refs/tags/v0.256.6.tar.gz"
  license "AGPL-3.0-only"

  depends_on "node@22"
  depends_on "tmux"
  depends_on "git"

  def install
    system "npm", "ci", "--omit=dev"
    libexec.install Dir["*"]
    bin.install_symlink libexec/"bin/noyau.mjs" => "noyau"
  end

  test do
    assert_match "Usage : noyau", shell_output("#{bin}/noyau --help")
  end
end
