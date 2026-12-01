#!/bin/sh
# Usage: ./bump-version.sh 1.8.0
# Updates the version everywhere so browsers load the new files.
set -e
NEW="$1"; [ -z "$NEW" ] && { echo "usage: $0 X.Y.Z"; exit 1; }
OLD=$(sed -n 's/.*APP_VERSION = "\(.*\)".*/\1/p' js/version.js)
sed -i "s/v=$OLD/v=$NEW/g" index.html js/app.js js/store.js
sed -i "s/\"$OLD\"/\"$NEW\"/" js/version.js version.json
echo "$OLD -> $NEW"
