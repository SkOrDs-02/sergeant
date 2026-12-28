/** @vitest-environment jsdom */
import { it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { Component } from "./route";
it("старе посилання повертає на Головну без вибору модулів", async () => {
  render(
    <MemoryRouter initialEntries={["/onboarding/start"]}>
      <Routes>
        <Route path="/onboarding/*" element={<Component />} />
        <Route path="/" element={<div>Головна</div>} />
      </Routes>
    </MemoryRouter>,
  );
  expect(await screen.findByText("Головна")).toBeInTheDocument();
});
