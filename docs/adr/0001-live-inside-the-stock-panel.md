# Live inside the stock panel

The bar is a child of GNOME's own `Main.panel`. It is as wide as the monitor, which leaves the stock boxes no room, and it moves the stock indicators into its own plates. The alternative is a separate panel with the stock one hidden, as Dash to Panel does. We stay inside because keyboard shortcuts, menu handling, reserved screen space, fullscreen and other extensions' indicators then keep working without being rebuilt. The price is reliance on private fields such as `_centerBox` and `_volumeOutput`, so each new GNOME release needs a check.
