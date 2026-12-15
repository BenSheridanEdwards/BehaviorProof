import { useState } from "react";

export function Checkout() {
  const [paid, setPaid] = useState(false);
  const [note, setNote] = useState("");

  function wrap() {
    setNote("Gift wrapped");
  }

  return (
    <main>
      <h1>Checkout</h1>
      <button type="button" onClick={() => setPaid(true)}>
        Pay
      </button>
      <button type="button" onClick={wrap}>
        Wrap as a gift
      </button>
      {paid ? <p role="status">Payment complete</p> : null}
      {note ? <p>{note}</p> : null}
    </main>
  );
}
