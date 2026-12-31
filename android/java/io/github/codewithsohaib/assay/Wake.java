package io.github.codewithsohaib.assay;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** After the phone restarts, or the app is updated, go on watching if there were alerts to watch. */
public final class Wake extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        if (!WatchService.wanted(c)) return;
        WatchService.plan(c, 60);         // the first minutes are busy, and Android may end the app again at once
        WatchService.start(c);
    }
}
