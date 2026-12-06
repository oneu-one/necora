const { pi } = require("./neco/pigpio.cjs");
const { ADS1115 } = require("./neco/ads1115.cjs");

async function main() {
  const gpio = await pi("zero.local");
  if (!gpio.connected) throw new Error("pigpiod に接続できません");

  const adc = new ADS1115(gpio);
  try {
    await adc.init(1, 0x48);
    adc.gain = 1; // フルスケール ±4.096 V
    const raw = await adc.measure("0+GND");
    console.log({ raw, volts: (raw * 4.096) / 32768 });
  } finally {
    try {
      await adc.close();
    } finally {
      await gpio.stop();
    }
  }
}

main().catch(console.error);
