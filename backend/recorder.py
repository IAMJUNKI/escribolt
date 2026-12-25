import sounddevice as sd
import numpy as np
import soundfile as sf
import threading
import time
import os
import sys
import queue as queue_mod

# Hack to fix webrtcvad import issue on Python 3.13+ where pkg_resources is missing
if "pkg_resources" not in sys.modules:
    class _PkgResourcesShim:
        class _Distribution:
            version = "2.0.10"

        @staticmethod
        def get_distribution(_name):
            return _PkgResourcesShim._Distribution()

    sys.modules["pkg_resources"] = _PkgResourcesShim()

import webrtcvad
import collections


# Opening a CoreAudio input can fail briefly while macOS is switching the
# default device or releasing a stream owned by a previous session. These are
# safe to retry once after cleaning up the old stream handle.
_TRANSIENT_PORTAUDIO_ERROR_MARKERS = (
    "PaErrorCode -9986",  # paInternalError
    "PaErrorCode -9985",  # paDeviceUnavailable
    "Internal PortAudio error",
    "Device unavailable",
)
_STREAM_RETRY_DELAY_SECONDS = 0.15

# The microphone is read in PortAudio's blocking mode. Its own native thread
# fills a ring buffer, and a Python thread drains it. With a Python callback
# instead, every 30 ms block needed the GIL in time: when the backend was held
# up for a few seconds, CoreAudio dropped the audio of that stretch and the
# dictation lost its words (a 34 s clip went from "It's all about finding that
# rhythm ... seeing where the day takes us. No big deal" to "It's all about No
# big deal"). On macOS the ring holds about twice the requested latency, so
# 8 s keeps about 16 s of audio (1 MB) while Python is stalled. Reads still
# arrive every ~90 ms.
_CAPTURE_BUFFER_LATENCY_SECONDS = 8.0
# How often the reader looks for new audio.
_CAPTURE_POLL_SECONDS = 0.01
# After the user stops, the reader keeps going this long so the last block the
# device was still filling reaches the recording.
_CAPTURE_TAIL_SECONDS = 0.1


class AudioRecorder:
    def __init__(
        self,
        output_filename="temp_recording.wav",
        vad_aggressiveness=3,
        silence_limit_seconds=1.5,
        pre_trigger_duration_seconds=2.0,
        enable_silence_autostop=False,
    ):
        self.output_filename = output_filename
        self.samplerate = 16000
        self.channels = 1
        # WebRTC VAD requires 10, 20, or 30ms frames.
        # At 16000Hz, 30ms = 480 samples.
        self.frame_duration_ms = 30
        self.chunk_size = int(self.samplerate * self.frame_duration_ms / 1000)
        
        self.vad = webrtcvad.Vad(vad_aggressiveness)
        self.silence_limit_seconds = silence_limit_seconds
        self.enable_silence_autostop = bool(enable_silence_autostop)

        self.stop_event = threading.Event()
        self.triggered = False
        self.silence_counter = 0
        self.speech_chunks = []
        self.stream_stopped = False
        self.is_recording = False  # True when record() is actively capturing
        self._record_lock = threading.Lock()
        self._lifecycle_lock = threading.RLock()
        self._stream_lock = threading.RLock()
        self._buffer_lock = threading.Lock()
        self._trigger_lock = threading.Lock()
        
        # Ring buffer for pre-trigger audio (always filling while stream is open).
        # Kept configurable so we can tune latency vs. first-word capture.
        safe_pre_trigger_duration = max(0.3, min(3.0, float(pre_trigger_duration_seconds)))
        pre_trigger_chunks = int(safe_pre_trigger_duration / (self.frame_duration_ms / 1000))
        self.ring_buffer = collections.deque(maxlen=pre_trigger_chunks)
        self.vad_trigger_window_chunks = max(2, int(0.3 / (self.frame_duration_ms / 1000)))
        self.vad_trigger_min_voiced_chunks = 2
        # Streaming STT performs better when we avoid sending long pre-speech silence.
        # Keep a larger lead-in (up to 1.2s / 40 chunks) so first phonemes are perfectly preserved without latency.
        self.streaming_lead_in_chunks = max(10, min(50, int(1.2 / (self.frame_duration_ms / 1000))))
        
        # The microphone stream will be started on-demand in record()
        self._stream = None
        # The thread that drains the stream's buffer into _audio_callback.
        self._reader_thread = None
        self._reader_stop = None
        self._armed = False
        self.last_error_code = None
        self.last_error_message = ''
        self._streaming_queue = None  # Set when streaming mode is active

    def _set_error(self, code, message):
        self.last_error_code = code
        self.last_error_message = str(message or '').strip()

    def clear_last_error(self):
        self.last_error_code = None
        self.last_error_message = ''

    def get_last_error(self):
        if not self.last_error_code:
            return None
        return {
            "code": self.last_error_code,
            "message": self.last_error_message or self.last_error_code,
        }

    @staticmethod
    def _is_transient_portaudio_error(error):
        message = str(error or "")
        return any(marker in message for marker in _TRANSIENT_PORTAUDIO_ERROR_MARKERS)

    @staticmethod
    def _refresh_input_devices():
        """Make PortAudio see the microphones connected right now.

        PortAudio lists the devices, and the default one, only when it is
        initialized. Without this, removing earbuds leaves every dictation
        opening the missing device, and connecting some leaves it on the old
        microphone. It takes about 2 ms, but invalidates open streams: call it
        only while none is open.
        """
        try:
            # Zero if an earlier refresh terminated but could not initialize.
            if sd._initialized:
                sd._terminate()
            sd._initialize()
        except Exception as error:
            print(f"[mic] Could not refresh the audio devices: {error}")

    @staticmethod
    def _describe_input_device():
        """Return a compact diagnostic for the current default input device."""
        try:
            device = sd.query_devices(kind="input")
            name = str(device.get("name") or "unknown")
            host_api = device.get("hostapi")
            host_api_name = "unknown"
            if host_api is not None:
                try:
                    host_api_name = str(sd.query_hostapis(int(host_api)).get("name") or host_api)
                except Exception:
                    host_api_name = str(host_api)
            channels = device.get("max_input_channels", "unknown")
            sample_rate = device.get("default_samplerate", "unknown")
            return (
                f"input={name!r}, host_api={host_api_name}, "
                f"max_input_channels={channels}, default_samplerate={sample_rate}"
            )
        except Exception as error:
            return f"input_device_unavailable={type(error).__name__}: {error}"

    @staticmethod
    def _close_stream_instance(stream, log_prefix=""):
        """Stop and close one PortAudio stream, even when stopping raises."""
        if stream is None:
            return

        try:
            if getattr(stream, "active", False):
                stream.stop()
        except Exception as error:
            print(f"{log_prefix}Error stopping mic stream: {error}")

        close = getattr(stream, "close", None)
        if callable(close):
            try:
                close()
            except Exception as error:
                print(f"{log_prefix}Error closing mic stream: {error}")

    def _start_stream(self):
        """Start or resume the microphone stream."""
        with self._stream_lock:
            if self._stream is not None and getattr(self._stream, "active", False):
                return True

            # A stopped stream still owns its native PortAudio handle. Always
            # close it before opening a fresh stream so device changes and
            # failed starts cannot leave a stale handle behind.
            if self._stream is not None:
                self._stop_reader()
                old_stream = self._stream
                self._stream = None
                self._close_stream_instance(old_stream, log_prefix="[mic] ")

            last_error = None
            for attempt in range(2):
                stream = None
                # Before the retry too: macOS may only now have switched devices.
                self._refresh_input_devices()
                try:
                    # No callback: PortAudio buffers the audio natively and
                    # _read_stream drains it (see _CAPTURE_BUFFER_LATENCY_SECONDS).
                    stream = sd.InputStream(
                        samplerate=self.samplerate,
                        channels=self.channels,
                        blocksize=self.chunk_size,
                        latency=_CAPTURE_BUFFER_LATENCY_SECONDS,
                        dtype='float32'
                    )
                    stream.start()
                    self._stream = stream
                    self._start_reader(stream)
                    print("Microphone stream initialized and started.")
                    return True
                except Exception as error:
                    last_error = error
                    # InputStream construction can fail after allocating a
                    # native handle, and start() can fail after construction.
                    # Clean up both cases before retrying or reporting.
                    self._close_stream_instance(stream, log_prefix="[mic] ")
                    if attempt == 0 and self._is_transient_portaudio_error(error):
                        print(
                            "[mic] Transient PortAudio open failure; "
                            f"retrying in {_STREAM_RETRY_DELAY_SECONDS:.2f}s: {error}"
                        )
                        time.sleep(_STREAM_RETRY_DELAY_SECONDS)
                        continue
                    break

            diagnostic = self._describe_input_device()
            message = f"Failed to start microphone stream: {last_error} ({diagnostic})"
            print(f"[mic] {message}")
            self._set_error("mic_start_failed", message)
            return False

    def _start_reader(self, stream):
        stop_event = threading.Event()
        thread = threading.Thread(
            target=self._read_stream, args=(stream, stop_event), name="mic-reader", daemon=True,
        )
        self._reader_thread = thread
        self._reader_stop = stop_event
        thread.start()

    def _stop_reader(self, tail_seconds=0.0):
        """Stop the reader after it has handed every buffered block to _audio_callback.

        With tail_seconds, it first keeps reading that long, for the audio the
        device captured just before the stop but had not delivered yet.
        """
        thread, stop_event = self._reader_thread, self._reader_stop
        self._reader_thread = None
        self._reader_stop = None
        if thread is None:
            return
        if tail_seconds > 0 and thread.is_alive():
            time.sleep(tail_seconds)
        stop_event.set()
        if thread is not threading.current_thread():
            thread.join(timeout=2.0)

    def _read_stream(self, stream, stop_event):
        """Hand the stream's audio to _audio_callback in 30 ms blocks until stopped.

        Only whole blocks are read, so a read never waits. Once stopped, the
        blocks already buffered are read before returning.
        """
        chunk = self.chunk_size
        while True:
            stopping = stop_event.is_set()
            try:
                backlog = stream.read_available
                if backlog >= self.samplerate:
                    # Python was held up; this audio would have been lost with a callback.
                    print(f"[mic] Catching up on {backlog / self.samplerate:.1f}s of buffered audio")
                while stream.read_available >= chunk:
                    data, overflowed = stream.read(chunk)
                    self._audio_callback(data, chunk, None, "input overflow" if overflowed else None)
            except Exception as error:
                if not stop_event.is_set():
                    print(f"[mic] Reading the microphone stream failed: {error}")
                return
            if stopping:
                return
            stop_event.wait(_CAPTURE_POLL_SECONDS)

    def _stop_stream(self):
        """Stop the microphone stream to release hardware device and hide orange dot."""
        with self._stream_lock:
            self._stop_reader()
            stream = self._stream
            self._stream = None
            if stream is not None:
                self._close_stream_instance(stream, log_prefix="[mic] ")
                print("Microphone stream stopped and closed to release hardware.")
        with self._buffer_lock:
            self.ring_buffer.clear()

    def arm(self):
        """Start filling the pre-trigger buffer before recording officially begins."""
        with self._lifecycle_lock:
            if self.is_recording:
                return True
            with self._stream_lock:
                if self._stream is not None and self._stream.active:
                    self._armed = True
                    return True
                with self._buffer_lock:
                    self.ring_buffer.clear()
                self.stop_event.clear()
                self._armed = self._start_stream()
                return self._armed

    def disarm(self):
        """Release an armed stream when dictation is cancelled before recording."""
        with self._lifecycle_lock:
            if self.is_recording:
                return False
            self._armed = False
            self._stop_stream()
            return True

    def _take_ring_snapshot(self):
        with self._buffer_lock:
            ring_snapshot = list(self.ring_buffer)
            self.ring_buffer.clear()
        return ring_snapshot

    def _ring_buffer_has_voice_trigger(self, recent_only=True):
        with self._buffer_lock:
            ring_snapshot = list(self.ring_buffer)
        if recent_only:
            ring_snapshot = ring_snapshot[-self.vad_trigger_window_chunks:]
        voiced_chunks = sum(1 for _data, is_speech in ring_snapshot if is_speech)
        return voiced_chunks >= self.vad_trigger_min_voiced_chunks

    def _flush_ring_buffer_to_speech_chunks(self):
        with self._trigger_lock:
            if self.triggered:
                return
            print("Voice detected! Triggering...")
            self.triggered = True
            ring_snapshot = self._take_ring_snapshot()
        lead_start_index = max(0, len(ring_snapshot) - self.streaming_lead_in_chunks)
        for idx, (data, is_speech_frame) in enumerate(ring_snapshot):
            self.speech_chunks.append(data)
            if self._streaming_queue is not None:
                should_emit_to_stream = is_speech_frame or idx >= lead_start_index
                if not should_emit_to_stream:
                    continue
                try:
                    self._streaming_queue.put_nowait(data.tobytes())
                except queue_mod.Full:
                    pass

    def _audio_callback(self, indata, frames, time_info, status):
        """Callback: fills ring buffer, captures speech when recording."""
        if status:
            print(f"Audio Callback Status: {status}")
        
        # Convert float32 to int16 for VAD
        audio_data = (indata * 32767).astype(np.int16)
        
        is_speech = False
        try:
            is_speech = self.vad.is_speech(audio_data.tobytes(), self.samplerate)
        except Exception:
            pass

        if not self.is_recording:
            # Not recording — just keep filling ring buffer silently
            with self._buffer_lock:
                self.ring_buffer.append((audio_data, is_speech))
            return

        # --- Active recording mode ---
        if not self.triggered:
            with self._buffer_lock:
                self.ring_buffer.append((audio_data, is_speech))
            
            # Trigger quickly while still rejecting obvious noise bursts.
            if self._ring_buffer_has_voice_trigger():
                self._flush_ring_buffer_to_speech_chunks()
        else:
            self.speech_chunks.append(audio_data)
            if self._streaming_queue is not None:
                try:
                    self._streaming_queue.put_nowait(audio_data.tobytes())
                except queue_mod.Full:
                    pass

            if self.enable_silence_autostop:
                if not is_speech:
                    self.silence_counter += 1
                else:
                    self.silence_counter = 0

                max_silence_chunks = int(self.silence_limit_seconds / (self.frame_duration_ms / 1000))
                if self.silence_counter > max_silence_chunks:
                    print(f"Silence detected (> {self.silence_limit_seconds}s), stopping...")
                    self.stream_stopped = True

    def stop(self):
        """Signal the recorder to stop immediately."""
        self.stop_event.set()

    def record(self):
        """Records audio using VAD."""
        if not self._record_lock.acquire(blocking=False):
            print("Recording request ignored: another recording is already active.")
            self._set_error("recording_busy", "Another recording is already active.")
            return None

        print("Listening for speech...")
        self.clear_last_error()

        try:
            with self._lifecycle_lock:
                # Start stream on-demand, preserving audio captured while armed.
                was_armed = self._armed
                self._armed = False
                if not self._start_stream():
                    print("Microphone failed to start. Aborting record.")
                    return None

                self.speech_chunks = []
                self.triggered = False
                self.silence_counter = 0
                if not was_armed:
                    self.stop_event.clear()
                self.stream_stopped = False

                # Activate recording mode (callback starts capturing)
                self.is_recording = True

            # Speech may have completed during the arming delay. Flush it before
            # waiting for another callback so short opening words are retained.
            if self._ring_buffer_has_voice_trigger(recent_only=False):
                self._flush_ring_buffer_to_speech_chunks()

            start_time = time.time()
            while True:
                if self.stream_stopped:
                    break
                
                if self.stop_event.is_set():
                    print("Manual stop requested.")
                    self._set_error("recording_stopped", "Recording was stopped before completion.")
                    break

                if self.triggered and time.time() - start_time > 240:
                    print("Max duration reached (4 minutes).")
                    self._set_error("max_duration_reached", "Recording reached the maximum duration.")
                    break
                
                if not self.triggered and time.time() - start_time > 30:
                    print("No speech detected (timeout 30s).")
                    self._set_error("no_speech_timeout", "No speech detected before timeout.")
                    break
                     
                self.stop_event.wait(0.1)
        finally:
            with self._lifecycle_lock:
                # The audio the reader has not handed over yet belongs to this recording.
                self._stop_reader(tail_seconds=_CAPTURE_TAIL_SECONDS)
                self.is_recording = False
                self._armed = False
                self._stop_stream()
            self._record_lock.release()
            
        return self.save_recording()

    def record_streaming(self):
        """Records audio and yields raw PCM16 chunks in real-time for streaming transcription."""
        if not self._record_lock.acquire(blocking=False):
            self._set_error("recording_busy", "Another recording is already active.")
            raise RuntimeError(self.last_error_message or "Another recording is already active.")

        print("Listening for speech (streaming mode)...")
        self.clear_last_error()

        try:
            with self._lifecycle_lock:
                was_armed = self._armed
                self._armed = False
                if not self._start_stream():
                    print("Microphone failed to start. Aborting streaming record.")
                    raise RuntimeError(self.last_error_message or "Microphone failed to start.")

                self.speech_chunks = []
                self.triggered = False
                self.silence_counter = 0
                if not was_armed:
                    self.stop_event.clear()
                self.stream_stopped = False

                self._streaming_queue = queue_mod.Queue(maxsize=500)
                self.is_recording = True

            # Trigger instantly for streaming mode to bypass local VAD trigger latency
            self.triggered = True
            ring_snapshot = self._take_ring_snapshot()
            lead_start_index = max(0, len(ring_snapshot) - self.streaming_lead_in_chunks)
            for idx, (data, is_speech_frame) in enumerate(ring_snapshot):
                self.speech_chunks.append(data)
                should_emit_to_stream = is_speech_frame or idx >= lead_start_index
                if should_emit_to_stream:
                    try:
                        self._streaming_queue.put_nowait(data.tobytes())
                    except queue_mod.Full:
                        pass

            start_time = time.time()
            while True:
                if self.stream_stopped or self.stop_event.is_set():
                    break

                if self.triggered and time.time() - start_time > 240:
                    print("Max duration reached (4 minutes).")
                    break

                if not self.triggered and time.time() - start_time > 30:
                    print("No speech detected (timeout 30s).")
                    break

                # Drain all available chunks
                try:
                    while True:
                        chunk = self._streaming_queue.get_nowait()
                        yield chunk
                except queue_mod.Empty:
                    pass

                time.sleep(0.01)

            # Final drain, after the reader has queued the audio it still held.
            with self._lifecycle_lock:
                self._stop_reader(tail_seconds=_CAPTURE_TAIL_SECONDS)
            try:
                while True:
                    chunk = self._streaming_queue.get_nowait()
                    yield chunk
            except queue_mod.Empty:
                pass
        finally:
            with self._lifecycle_lock:
                self.is_recording = False
                self._armed = False
                self._streaming_queue = None
                self._stop_stream()
            self._record_lock.release()
            # Still save the full recording as a backup file
            self.save_recording()

    def save_recording(self):
        if not self.speech_chunks:
            print("No speech recorded.")
            if not self.last_error_code:
                self._set_error("no_speech_recorded", "No speech was captured by the microphone.")
            return None
        
        data = np.concatenate(self.speech_chunks, axis=0)
        
        # Check if recording is too short (likely noise)
        duration = len(data) / self.samplerate
        if duration < 0.5:
            print(f"Recording too short ({duration:.2f}s), ignoring.")
            self._set_error("speech_too_short", f"Captured speech was too short ({duration:.2f}s).")
            return None

        sf.write(self.output_filename, data, self.samplerate)
        print(f"Saved to {self.output_filename} ({duration:.2f}s)")
        self.clear_last_error()
        return os.path.abspath(self.output_filename)

if __name__ == "__main__":
    recorder = AudioRecorder()
    recorder.record()
