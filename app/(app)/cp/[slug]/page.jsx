"use client";
import React, { use } from "react";
import CustomPageView from "@/components/customPages/CustomPageView";

export default function CustomPageRoute({ params }) {
  const { slug } = use(params);
  return <CustomPageView slug={slug} />;
}
