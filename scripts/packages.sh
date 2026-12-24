#!/bin/sh
# Installs and packs Lin packages.
#
#   scripts/packages.sh install   put every dependency, and theirs, in lin_modules/
#   scripts/packages.sh pack      build dist/<name>.tar.gz and print its sha256 (needs GNU tar)
#
# LIN_PACKAGE_<NAME>=/path installs a local checkout in place of a release, where <NAME> is the
# package name in capitals with - as _. It is copied, so install again after changing it.
set -eu

cd "$(dirname "$0")/.."
ROOT=$(pwd)

die() {
  echo "packages: $*" >&2
  exit 1
}

sha_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

# A lin-package.json on one line
flat() {
  tr -d '\n\r' < "$1"
  echo
}

# The string value of a top level field of a lin-package.json
field() {
  flat "$1" | sed 's/"dependencies".*//' | sed -n "s/.*\"$2\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p"
}

listed_files() {
  flat "$1" | sed -n 's/.*"files"[[:space:]]*:[[:space:]]*\[\([^]]*\)\].*/\1/p' | tr ',' '\n' | sed -n 's/.*"\(.*\)".*/\1/p'
}

# "name repo version sha256" for each dependency
dependencies() {
  flat "$1" | sed -n 's/.*"dependencies"[[:space:]]*:[[:space:]]*{\(.*\)/\1/p' | awk '
    function value(key,    found) {
      if (!match($0, "\"" key "\"[ \t]*:[ \t]*\"[^\"]*\"")) return "-"
      found = substr($0, RSTART, RLENGTH)
      sub(/"$/, "", found)
      sub(/.*"/, "", found)
      return found
    }
    BEGIN { RS = "}" }
    {
      if (!match($0, /"[^"]+"[ \t]*:[ \t]*[{]/)) exit
      name = substr($0, RSTART + 1)
      sub(/".*/, "", name)
      print name, value("repo"), value("version"), value("sha256")
    }'
}

# Lin files of a package directory, without its specs
sources() {
  listed_files "$1/lin-package.json" | while read -r entry; do
    (cd "$1" && find "$entry" -type f -name '*.lin' ! -name '*.test.lin')
  done
}

copy_checkout() {
  from=$1
  to=$2
  { echo lin-package.json; sources "$from"; } | while read -r file; do
    mkdir -p "$to/$(dirname "$file")"
    cp "$from/$file" "$to/$file"
  done
}

# install_one name repo version sha256 wanted-by
install_one() {
  name=$1 repo=$2 version=$3 sha=$4 by=$5
  case $name in *[!A-Za-z0-9_-]* | "") die "bad package name '$name' required by $by" ;; esac

  seen=$(sed -n "s/^$name \([^ ]*\) \(.*\)/\1 \2/p" "$WORK/installed")
  if [ -n "$seen" ]; then
    [ "${seen%% *}" = "$version" ] ||
      die "two versions of $name: ${seen%% *} required by ${seen#* } and $version required by $by"
    return 0
  fi
  echo "$name $version $by" >> "$WORK/installed"

  dir=lin_modules/$name
  variable=LIN_PACKAGE_$(echo "$name" | tr 'a-z-' 'A-Z_')
  eval "checkout=\${$variable:-}"

  if [ -n "$checkout" ]; then
    echo "$name from $checkout"
    rm -rf "${dir:?}"
    mkdir -p "$dir"
    copy_checkout "$checkout" "$dir"
  elif [ -f "$dir/.sha256" ] && [ "$(cat "$dir/.sha256")" = "$sha" ]; then
    echo "$name $version already installed"
  else
    url=https://github.com/$repo/releases/download/v$version/$name.tar.gz
    echo "$name $version from $url"
    curl -fsSL --retry 3 -o "$WORK/$name.tar.gz" "$url" || die "could not download $url"
    actual=$(sha_of "$WORK/$name.tar.gz")
    [ "$actual" = "$sha" ] || die "$name $version has sha256 $actual, $by expects $sha"
    rm -rf "${dir:?}"
    mkdir -p "$dir"
    tar -xzf "$WORK/$name.tar.gz" -C "$dir"
    echo "$sha" > "$dir/.sha256"
  fi

  manifest=$dir/lin-package.json
  [ -f "$manifest" ] || die "$name has no lin-package.json"
  if [ -n "$(dependencies "$manifest")" ] && [ ! -e "$dir/lin_modules" ]; then
    # so that its own "../lin_modules/..." imports reach the one copy of each package
    ln -s .. "$dir/lin_modules"
  fi
  echo "$manifest $name" >> "$WORK/queue"
}

install() {
  WORK=$(mktemp -d)
  trap 'rm -rf "${WORK:?}"' EXIT
  : > "$WORK/installed"
  echo "lin-package.json $(field lin-package.json name)" > "$WORK/queue"
  mkdir -p lin_modules

  line=1
  while next=$(sed -n "${line}p" "$WORK/queue") && [ -n "$next" ]; do
    dependencies "${next%% *}" > "$WORK/dependencies"
    while read -r name repo version sha; do
      install_one "$name" "$repo" "$version" "$sha" "${next#* }"
    done < "$WORK/dependencies"
    line=$((line + 1))
  done
}

pack() {
  name=$(field lin-package.json name)
  WORK=$(mktemp -d)
  trap 'rm -rf "${WORK:?}"' EXIT
  { echo lin-package.json; echo LICENSE; echo README.md; sources "$ROOT"; } | LC_ALL=C sort > "$WORK/list"
  mkdir -p dist
  # v7 headers, which every version of GNU tar writes alike
  tar --format=v7 --owner=0 --group=0 --numeric-owner --mtime='UTC 1970-01-01' \
    --mode='u+rw,go+r,go-w' --no-recursion -cf "$WORK/$name.tar" -T "$WORK/list"
  gzip -9 -n < "$WORK/$name.tar" > "dist/$name.tar.gz"
  echo "$(sha_of "dist/$name.tar.gz")  dist/$name.tar.gz"
}

case ${1:-} in
  install) install ;;
  pack) pack ;;
  *) die "usage: scripts/packages.sh install|pack" ;;
esac
