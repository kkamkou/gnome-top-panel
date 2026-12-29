UUID := twoka-desktop-panel@desktop-distro
ZIP := build/$(UUID).shell-extension.zip
SOURCES := $(shell find src -type f -not -name gschemas.compiled)

.PHONY: all test install link clean

all: $(ZIP)

$(ZIP): $(SOURCES)
	mkdir -p build
	gnome-extensions pack src --force --out-dir build \
		$(foreach f,bar claude font ghostty gpu logic player popups shapes sound stats taskbar tray,--extra-source=$(f).js) --extra-source=icons

test:
	gjs -m tests/logic.test.js

install: $(ZIP)
	gnome-extensions install --force $(ZIP)

# Run from this checkout. Changes take effect at the next login.
link:
	glib-compile-schemas --strict src/schemas
	mkdir -p $(HOME)/.local/share/gnome-shell/extensions
	ln -sfnT $(CURDIR)/src $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

clean:
	rm -rf build src/schemas/gschemas.compiled
