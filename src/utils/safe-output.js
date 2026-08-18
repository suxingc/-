const guardedStreams = new WeakSet();

function installOutputGuard(stream) {
    if (!stream || typeof stream.on !== 'function' || guardedStreams.has(stream)) {
        return;
    }

    guardedStreams.add(stream);
    stream.on('error', () => {
        // Logging is diagnostic only.  In a GUI application, a closed or
        // otherwise unavailable output stream must not crash the main process.
    });
}

function installOutputGuards(streams = [process.stdout, process.stderr]) {
    streams.forEach(installOutputGuard);
}

function safeWriteLine(stream, message) {
    if (!stream || stream.destroyed || stream.writable === false || typeof stream.write !== 'function') {
        return false;
    }

    try {
        return stream.write(`${message}\n`);
    } catch (error) {
        if (error && (error.code === 'EPIPE' || error.code === 'ERR_STREAM_DESTROYED')) {
            return false;
        }
        return false;
    }
}

module.exports = {
    installOutputGuard,
    installOutputGuards,
    safeWriteLine
};
