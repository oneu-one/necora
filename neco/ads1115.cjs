/*** 16ビット A/D コンバータ ADS1115 ***/

const REGISTER_CONVERSION = 0x00;
const REGISTER_CONFIG = 0x01;
const CONFIG_OS = 0x8000;
const CONFIG_SINGLE_SHOT = 0x0100;
const CONFIG_RATE_128_SPS = 0x0080;
const CONFIG_DISABLE_COMPARATOR = 0x0003;
const CONVERSION_TIMEOUT_MS = 100;
const POLL_INTERVAL_SECONDS = 0.005;

// Config レジスタの MUX と PGA のフィールド値。
const MUX = new Map([
  ["0+1", 0],
  ["0+3", 1],
  ["1+3", 2],
  ["2+3", 3],
  ["0+GND", 4],
  ["1+GND", 5],
  ["2+GND", 6],
  ["3+GND", 7],
]);
const PGA = new Map([
  ["2/3", 0],
  ["1", 1],
  ["2", 2],
  ["4", 3],
  ["8", 4],
  ["16", 5],
]);

class ADS1115 {
  constructor(pi) {
    this.pi = pi;
    this.i2cHand = null;
    this._gain = "2/3";
    this._operationQueue = Promise.resolve();
  }

  get gain() {
    return this._gain;
  }

  set gain(value) {
    const gain = value === 2 / 3 ? "2/3" : String(value);
    if (!PGA.has(gain)) {
      throw new RangeError(`Invalid ADS1115 gain: ${value}`);
    }
    this._gain = gain;
  }

  async init(i2c_bus, i2c_address = 0x48, i2c_flags = 0) {
    if (
      !Number.isInteger(i2c_address) ||
      i2c_address < 0x48 ||
      i2c_address > 0x4b
    ) {
      throw new RangeError("ADS1115 I2C address must be from 0x48 to 0x4b");
    }

    return this._enqueueOperation(async () => {
      if (this.i2cHand !== null) {
        throw new Error("ADS1115 is already initialized");
      }

      const handle = await this.pi.i2c_open(i2c_bus, i2c_address, i2c_flags);
      if (handle < 0) throw new Error(`ADS1115 i2c_open failed: ${handle}`);

      this.i2cHand = handle;
      return handle;
    });
  }

  async measure(mux) {
    const channel = MUX.get(mux);
    if (channel === undefined) throw new RangeError(`Invalid ADS1115 mux: ${mux}`);

    const config =
      CONFIG_OS |
      (channel << 12) |
      (PGA.get(this._gain) << 9) |
      CONFIG_SINGLE_SHOT |
      CONFIG_RATE_128_SPS |
      CONFIG_DISABLE_COMPARATOR;

    return this._enqueueOperation(async () => {
      const handle = this.i2cHand;
      if (handle === null) throw new Error("Call ADS1115.init() before measure()");

      const command = Buffer.alloc(3);
      command[0] = REGISTER_CONFIG;
      command.writeUInt16BE(config, 1);
      await this._writeDevice(handle, command);

      // OS ビットは変換中が 0、完了が 1。変換周期は 128 SPS で約 8 ms。
      const deadline = performance.now() + CONVERSION_TIMEOUT_MS;
      while (performance.now() < deadline) {
        const status = await this._readRegister(handle, REGISTER_CONFIG);
        if (status.readUInt16BE() & CONFIG_OS) {
          const result = await this._readRegister(handle, REGISTER_CONVERSION);
          return result.readInt16BE();
        }
        await this.pi.sleep(POLL_INTERVAL_SECONDS);
      }

      throw new Error("ADS1115 conversion timed out");
    });
  }

  async close() {
    return this._enqueueOperation(async () => {
      if (this.i2cHand === null) return;

      const status = await this.pi.i2c_close(this.i2cHand);
      if (status < 0) throw new Error(`ADS1115 i2c_close failed: ${status}`);
      this.i2cHand = null;
    });
  }

  // 複数の I2C コマンドからなる1回の測定を、初期化や解放と直列に実行する。
  _enqueueOperation(operation) {
    const result = this._operationQueue.then(operation);
    this._operationQueue = result.catch(() => undefined);
    return result;
  }

  async _writeDevice(handle, data) {
    const status = await this.pi.i2c_write_device(handle, data);
    if (status < 0) throw new Error(`ADS1115 i2c_write_device failed: ${status}`);
  }

  async _readRegister(handle, register) {
    await this._writeDevice(handle, Buffer.from([register]));
    const [bytes, data] = await this.pi.i2c_read_device(handle, 2);
    if (bytes < 0) throw new Error(`ADS1115 i2c_read_device failed: ${bytes}`);
    if (bytes !== 2 || !Buffer.isBuffer(data) || data.length !== 2) {
      throw new Error(`ADS1115 expected 2 bytes from register ${register}`);
    }
    return data;
  }
}

module.exports = { ADS1115 };
