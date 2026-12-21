import anki.scheduler.CardAnswer;
import anki.scheduler.QueuedCards;
import com.google.protobuf.ByteString;
import com.google.protobuf.CodedOutputStream;
import net.ankiweb.rsdroid.Backend;
import net.ankiweb.rsdroid.BackendFactory;
import net.ankiweb.rsdroid.testing.RustBackendLoader;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;

import static anki.scheduler.CardAnswer.Rating.AGAIN;
import static anki.scheduler.CardAnswer.Rating.EASY;

// A separate process (and native loader directory) for each distribution.
public final class Study {
    private static int mode = -1;

    private static QueuedCards fetch(Backend b) throws Exception {
        if (mode < 0) return b.getQueuedCards(1, false); // P1 binary API, absent field
        var bytes = new java.io.ByteArrayOutputStream();
        var wire = CodedOutputStream.newInstance(bytes);
        wire.writeUInt32(1, 1);
        wire.writeUInt32(1001, mode); // write even zero, unlike a proto3 builder
        wire.flush();
        return QueuedCards.parseFrom(b.getQueuedCardsRaw(bytes.toByteArray()));
    }

    private static long seconds() {
        return System.currentTimeMillis() / 1000;
    }

    private static QueuedCards.QueuedCard read(Backend b, List<String> trace, String event) throws Exception {
        var q = fetch(b);
        var item = q.getCardsCount() == 0 ? null : q.getCards(0);
        // Keep every alternative, including the full current state, in wire format.
        String card = item == null ? "" : String.format(Locale.ROOT,
            ",\"id\":%d,\"kind\":\"%s\",\"type\":%d,\"states\":\"%s\"",
            item.getCard().getId(), item.getQueue(), item.getCard().getCtype(),
            HexFormat.of().formatHex(item.getStates().toByteArray()));
        trace.add(String.format(Locale.ROOT,
            "{\"event\":\"%s\",\"counts\":[%d,%d,%d]%s}", event,
            q.getNewCount(), q.getLearningCount(), q.getReviewCount(), card));
        return item;
    }

    private static void seed(Path dir, int mix) throws Exception {
        Files.createDirectories(dir);
        try (var b = BackendFactory.getBackend()) {
            b.openCollection(dir.resolve("collection.anki2").toString());
            String json = b.getDeckConfigLegacy(1).toStringUtf8()
                .replace("\"newMix\":0", "\"newMix\":" + mix);
            b.addOrUpdateDeckConfigLegacy(ByteString.copyFromUtf8(json));
            b.closeCollection(false);
        }
    }

    private static void study(Path seed, Path output, int mix) throws Exception {
        // The engine measures intraday elapsed_secs with its own wall clock.
        // Retry on a fresh copy if a second ticks during this small transaction.
        for (int attempt = 0; attempt < 4; attempt++) {
            Path dir = Files.createDirectories(output.resolve(mix + "-" + attempt));
            Path db = Files.copy(seed.resolve("collection.anki2"), dir.resolve("collection.anki2"));
            var trace = new ArrayList<String>();
            long start;
            try (var b = BackendFactory.getBackend()) {
                b.openCollection(db.toString());
                var day = b.schedTimingToday();
                int actualMix = b.getDeckConfig(1).getConfig().getNewMixValue();
                long remaining = day.getNextDayAt() - seconds();
                System.err.printf(Locale.ROOT,
                    "mix=%d attempt=%d daysElapsed=%d secondsToRollover=%d newMix=%d%n",
                    mix, attempt, day.getDaysElapsed(), remaining, actualMix);
                if (day.getDaysElapsed() != 30 || remaining < 3600 || actualMix != mix)
                    throw new IllegalStateException("unsafe rollover or incorrect preset");
                Thread.sleep(1010 - System.currentTimeMillis() % 1000);
                start = seconds();
                var item = read(b, trace, "start");
                boolean newAgain = false, reviewAgain = false;
                for (int i = 0; item != null; i++) {
                    if (i >= 15) throw new IllegalStateException("queue did not drain");
                    boolean again = switch (item.getQueue()) {
                        case NEW -> !newAgain;
                        case REVIEW -> !reviewAgain;
                        default -> false;
                    };
                    newAgain |= item.getQueue() == QueuedCards.Queue.NEW;
                    reviewAgain |= item.getQueue() == QueuedCards.Queue.REVIEW;
                    var states = item.getStates();
                    b.answerCard(CardAnswer.newBuilder()
                        .setCardId(item.getCard().getId())
                        .setCurrentState(states.getCurrent())
                        .setNewState(again ? states.getAgain() : states.getEasy())
                        .setRating(again ? AGAIN : EASY)
                        .setAnsweredAtMillis((day.getNextDayAt() - 14 * 3600) * 1000 + i * 1500L)
                        .setMillisecondsTaken(700 + i).build());
                    item = read(b, trace, again ? "again" : "easy");
                    if (i == 0) {
                        b.undo();
                        read(b, trace, "undo");
                        b.redo();
                        item = read(b, trace, "redo");
                    }
                    if (i == 3) {
                        b.closeCollection(false);
                        b.openCollection(db.toString());
                        item = read(b, trace, "resume");
                    }
                }
                if (!day.equals(b.schedTimingToday()))
                    throw new IllegalStateException("day changed");
                b.closeCollection(false);
            }
            if (seconds() == start) {
                Files.writeString(output.resolve(mix + ".json"),
                    "{\"attempt\":" + attempt + ",\"clock\":" + start +
                    ",\"trace\":[" + String.join(",", trace) + "]}");
                return;
            }
        }
        throw new IllegalStateException("could not keep elapsed_secs stable");
    }

    public static void main(String[] args) throws Exception {
        RustBackendLoader.INSTANCE.setPRINT_DEBUG(true);
        RustBackendLoader.ensureSetup();
        BackendFactory.setDefaultLegacySchema(false);
        if (args.length == 3) {
            mode = Integer.parseInt(args[2]);
            var nativeMethods = Class.forName("net.ankiweb.rsdroid.NativeMethods");
            var instance = nativeMethods.getField("INSTANCE").get(null);
            if (!Integer.valueOf(1).equals(nativeMethods.getMethod("todayReviewsFirstV1").invoke(instance)))
                throw new IllegalStateException("missing v1 JNI capability");
        }
        for (int mix = 0; mix <= 2; mix++) {
            Path dir = Path.of(args[0], Integer.toString(mix));
            if (args.length == 1) seed(dir, mix);
            else study(dir, Path.of(args[1]), mix);
        }
    }
}
